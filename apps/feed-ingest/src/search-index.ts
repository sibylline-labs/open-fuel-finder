import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Hera } from "@sibylline-labs/hera";
import { defineClient } from "@sibylline-labs/hera/v1/descriptors";
import type { ForecourtStation } from "@open-fuel-finder/fuel-core";
import { ForecourtListing, MAX_LISTINGS } from "../../search/src/contract.ts";
import type { SearchIndex } from "./env.ts";

export const searchIndexClient = defineClient({
  to: "srn:door:open-fuel-finder-search/index",
  in: ["srn:obj:fuel/listing#raw"],
});

const isListing = Schema.is(ForecourtListing);

function chunks<T>(items: readonly T[]): T[][] {
  return Array.from({ length: Math.ceil(items.length / MAX_LISTINGS) }, (_, i) =>
    items.slice(i * MAX_LISTINGS, (i + 1) * MAX_LISTINGS),
  );
}

/**
 * Sends one poll's stations to search and takes the closed ones out. A station the index would
 * refuse is left behind, so it cannot reject the batch it travels in.
 */
export const publishStations = Effect.fn("FeedIngest.publishStations")(function* (
  binding: SearchIndex,
  stations: readonly ForecourtStation[],
  closed: readonly string[],
) {
  const search = Hera.rpcClient(() => binding, { service: "open-fuel-finder-search" });
  const listings = stations.filter((station) => isListing(station));
  // Closures go first, so a batch the index cannot take does not keep a closed station searchable.
  for (const batch of chunks(closed)) yield* search.remove(batch);
  for (const batch of chunks(listings)) yield* search.index(batch);
  return { indexed: listings.length, unindexable: stations.length - listings.length, closed: closed.length };
});

/** Takes out open-feed stations search last saw before the time given, or all of them when null. */
export const retireStations = Effect.fn("FeedIngest.retireStations")(function* (
  binding: SearchIndex,
  lastSeenBeforeMs: number | null,
) {
  const search = Hera.rpcClient(() => binding, { service: "open-fuel-finder-search" });
  return yield* search.retireOpenFeed({ lastSeenBeforeMs });
});
