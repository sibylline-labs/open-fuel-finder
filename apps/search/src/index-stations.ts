import * as Effect from "effect/Effect";
import { fn as heraFn } from "@sibylline-labs/hera/core";
import { rpcClient } from "@sibylline-labs/hera/rpc";
import { findPostcodeDistrict, tileOf } from "@open-fuel-finder/fuel-core";
import {
  DIRECTORY_SHARDS,
  MAX_LISTINGS,
  type ForecourtListing,
  type Placement,
  type RetireRequest,
  type Shard,
  type ShardKey,
  type ShardLookup,
} from "./contract.ts";

/** Shards called at once by one request. */
export const SHARD_CONCURRENCY = 16;

export const callShard = (shards: ShardLookup, key: ShardKey) =>
  rpcClient<Shard>(shards(key), { service: "spatial-tile-index" });

function directoryOf(nodeId: string): ShardKey {
  let hash = 0;
  for (let i = 0; i < nodeId.length; i++) hash = (hash * 31 + nodeId.charCodeAt(i)) >>> 0;
  return `directory:${hash % DIRECTORY_SHARDS}`;
}

function groupBy<T>(items: Iterable<T>, keyOf: (item: T) => ShardKey) {
  const groups = new Map<ShardKey, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const held = groups.get(key);
    if (held) held.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

const eachShard = <T, A, E, R>(groups: Map<ShardKey, T[]>, run: (key: ShardKey, batch: T[]) => Effect.Effect<A, E, R>) =>
  Effect.forEach(groups, ([key, batch]) => run(key, batch), { concurrency: SHARD_CONCURRENCY });

const placementsOf = heraFn("Search.placementsOf")(function* (shards: ShardLookup, nodeIds: readonly string[]) {
  const found = yield* eachShard(groupBy(nodeIds, directoryOf), (key, ids) => callShard(shards, key).placements(ids));
  return new Map(found.flat().map((placement) => [placement.nodeId, placement]));
});

/** Takes each station out of a shard it was held in. */
const removeFrom = (shards: ShardLookup, held: readonly { readonly key: ShardKey; readonly nodeId: string }[]) =>
  eachShard(groupBy(held, ({ key }) => key), (key, entries) =>
    callShard(shards, key).remove(entries.map(({ nodeId }) => nodeId)),
  );

const shardsHolding = ({ nodeId, tile, region }: Placement) => [
  { key: tile as ShardKey, nodeId },
  ...(region ? [{ key: `region:${region}` as const, nodeId }] : []),
];

const record = (shards: ShardLookup, placements: readonly Placement[]) =>
  eachShard(groupBy(placements, ({ nodeId }) => directoryOf(nodeId)), (key, batch) =>
    callShard(shards, key).place(batch),
  );

/**
 * Writes each station to its tile and its region, taking a moved one out of its old ones. Safe to
 * repeat, and an older price never replaces a newer one. Old copies go first, then the placement is
 * recorded, then the station is written, so a batch that fails part-way leaves no copy that the
 * directory cannot find again.
 */
export const indexStations = heraFn("Search.indexStations")(function* (
  shards: ShardLookup,
  listings: readonly ForecourtListing[],
) {
  // Only one placement is recorded per station, so only one listing of it may be written.
  const unique = new Map<string, ForecourtListing>();
  for (const listing of listings) unique.set(listing.nodeId, listing);
  const before = yield* placementsOf(shards, [...unique.keys()]);
  const accepted: ForecourtListing[] = [];
  const placed: Placement[] = [];
  const stale: { key: ShardKey; nodeId: string }[] = [];
  let withoutRegion = 0;
  for (const listing of unique.values()) {
    const region = findPostcodeDistrict(listing.postcode)?.region ?? null;
    const next: Placement = {
      nodeId: listing.nodeId,
      tile: tileOf(listing),
      region,
      updatedMs: Math.max(...listing.prices.map((price) => Date.parse(price.priceLastUpdatedIso))),
    };
    const old = before.get(listing.nodeId);
    const moved = old !== undefined && (old.tile !== next.tile || old.region !== next.region);
    // A delayed copy must not move a station back.
    if (moved && next.updatedMs < old.updatedMs) continue;
    if (moved) {
      const kept = new Set(shardsHolding(next).map(({ key }) => key));
      stale.push(...shardsHolding(old).filter(({ key }) => !kept.has(key)));
    }
    if (region === null) withoutRegion++;
    accepted.push(listing);
    placed.push({ ...next, updatedMs: Math.max(next.updatedMs, old?.updatedMs ?? 0) });
  }

  yield* removeFrom(shards, stale);
  yield* record(shards, placed);
  const writes = accepted.flatMap((listing, index) =>
    shardsHolding(placed[index]!).map(({ key }) => ({ key, listing })),
  );
  const written = yield* eachShard(
    groupBy(writes, ({ key }) => key),
    (key, batch) =>
      Effect.map(callShard(shards, key).upsert(batch.map(({ listing }) => listing)), ({ pricesChanged }) =>
        key.startsWith("tile:") ? pricesChanged : 0,
      ),
  );
  return {
    stations: listings.length,
    pricesChanged: written.reduce((sum, count) => sum + count, 0),
    /** Searchable, but left out of the regional spreads: their postcode district is unknown. */
    withoutRegion,
  };
});

/** Takes closed stations out of every search and spread. Unknown ids are ignored. */
export const removeStations = heraFn("Search.removeStations")(function* (
  shards: ShardLookup,
  nodeIds: readonly string[],
) {
  const found = [...(yield* placementsOf(shards, nodeIds)).values()];
  yield* removeFrom(shards, found.flatMap(shardsHolding));
  yield* eachShard(
    groupBy(found.map(({ nodeId }) => nodeId), directoryOf),
    (key, ids) => callShard(shards, key).place(ids),
  );
  return { removed: found.length };
});

/**
 * Takes out the open-feed stations a feed has stopped publishing, or every one of them once the
 * statutory list has replaced the feeds. Removes in batches no shard will refuse.
 */
export const retireOpenFeed = heraFn("Search.retireOpenFeed")(function* (
  shards: ShardLookup,
  request: RetireRequest,
) {
  const directories = Array.from({ length: DIRECTORY_SHARDS }, (_, i) => `directory:${i}` as const);
  const found = yield* Effect.forEach(directories, (key) => callShard(shards, key).openFeedIds(request), {
    concurrency: SHARD_CONCURRENCY,
  });
  const nodeIds = found.flat();
  let removed = 0;
  for (let start = 0; start < nodeIds.length; start += MAX_LISTINGS) {
    removed += (yield* removeStations(shards, nodeIds.slice(start, start + MAX_LISTINGS))).removed;
  }
  return { removed };
});
