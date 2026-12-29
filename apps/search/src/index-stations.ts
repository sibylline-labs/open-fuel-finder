import * as Effect from "effect/Effect";
import { fn as heraFn } from "@sibylline-labs/hera/core";
import { rpcClient } from "@sibylline-labs/hera/rpc";
import { findPostcodeDistrict, tileOf } from "@open-fuel-finder/fuel-core";
import type { ForecourtListing, Shard, ShardKey, ShardLookup } from "./contract.ts";

/** Shards called at once by one request. */
export const SHARD_CONCURRENCY = 16;

export const callShard = (shards: ShardLookup, key: ShardKey) =>
  rpcClient<Shard>(shards(key), { service: "spatial-tile-index" });

/**
 * Writes each station to its tile and its region. Safe to repeat: a batch that failed part-way can be
 * sent again, and an older price never replaces a newer one.
 */
export const indexStations = heraFn("Search.indexStations")(function* (
  shards: ShardLookup,
  listings: readonly ForecourtListing[],
) {
  const byShard = new Map<ShardKey, ForecourtListing[]>();
  const add = (key: ShardKey, listing: ForecourtListing) => {
    const held = byShard.get(key);
    if (held) held.push(listing);
    else byShard.set(key, [listing]);
  };
  let withoutRegion = 0;
  for (const listing of listings) {
    add(tileOf(listing), listing);
    const region = findPostcodeDistrict(listing.postcode)?.region;
    if (region) add(`region:${region}`, listing);
    else withoutRegion++;
  }
  const written = yield* Effect.forEach(
    byShard,
    ([key, batch]) =>
      Effect.map(callShard(shards, key).upsert(batch), ({ pricesChanged }) =>
        key.startsWith("tile:") ? pricesChanged : 0,
      ),
    { concurrency: SHARD_CONCURRENCY },
  );
  return {
    stations: listings.length,
    pricesChanged: written.reduce((sum, count) => sum + count, 0),
    /** Searchable, but left out of the regional spreads: their postcode district is unknown. */
    withoutRegion,
  };
});
