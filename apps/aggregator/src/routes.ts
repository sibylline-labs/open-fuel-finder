/** The v1.3 read routes. No `cloudflare:workers` import, so they run under any router. */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HeraError } from "@sibylline-labs/hera/core";
import { publicRoute } from "@sibylline-labs/hera/routes";
import { rpcClient } from "@sibylline-labs/hera/rpc";
import {
  encodeFuelPrices,
  formatEffectiveStart,
  FUEL_FINDER_V1_3,
  parseFuelFinderTimestamp,
} from "@open-fuel-finder/fuel-core";
import {
  MAX_BATCH_NUMBER,
  SERVICE,
  type ForecourtDetails,
  type Page,
  type PageRequest,
  type Registry,
} from "./contract.ts";

/** On every page: the `effective-start-timestamp` for the next pull. Keep the one on page 1. */
export const NEXT_START_HEADER = "x-next-effective-start";

const PageQuery = Schema.Struct({
  "batch-number": Schema.optionalKey(
    Schema.String.check(
      Schema.makeFilter(
        (text: string) => /^[1-9]\d{0,3}$/.test(text) && Number(text) <= MAX_BATCH_NUMBER,
        { expected: `a whole number from 1 to ${MAX_BATCH_NUMBER}` },
      ),
    ),
  ),
  "effective-start-timestamp": Schema.optionalKey(
    Schema.String.check(
      Schema.makeFilter((text: string) => parseFuelFinderTimestamp(text) !== null, {
        expected: "a UTC time as YYYY-MM-DD HH:MM:SS",
      }),
    ),
  ),
});

function toPageRequest(query: typeof PageQuery.Type): PageRequest {
  const start = parseFuelFinderTimestamp(query["effective-start-timestamp"] ?? "");
  return {
    batch: Number(query["batch-number"] ?? 1),
    effectiveStartMs: start === null ? null : Date.parse(start),
  };
}

function encodeStation(site: ForecourtDetails) {
  return {
    node_id: site.nodeId,
    trading_name: site.tradingName,
    brand_name: site.brand,
    temporary_closure: site.closure === "temporary",
    permanent_closure: site.closure === "permanent",
    is_motorway_service_station: site.isMotorway,
    is_supermarket_service_station: site.isSupermarket,
    location: { postcode: site.postcode, latitude: site.latitude, longitude: site.longitude },
  };
}

/** v1.3 pages are bare arrays, and a page past the last one is a 404. */
function pageReply<A>(batch: number, page: Page<A>, encode: (record: A) => object) {
  return page.records.length === 0 && batch > 1
    ? Effect.fail(HeraError.notFound("No batch with that number"))
    : Effect.succeed(
        Response.json(page.records.map(encode), {
          headers: { [NEXT_START_HEADER]: formatEffectiveStart(page.nextStartMs) },
        }),
      );
}

export function makeSnapshotRoutes(registry: () => Registry) {
  const client = rpcClient<Registry>(registry, { service: "forecourt-registry" });
  return [
    publicRoute({
      name: "Snapshot.stations",
      method: "GET",
      path: FUEL_FINDER_V1_3.stationsPath,
      service: SERVICE,
      strictQuery: true,
      query: PageQuery,
      handler: ({ query }) => {
        const request = toPageRequest(query);
        return Effect.flatMap(client.stations(request), (page) => pageReply(request.batch, page, encodeStation));
      },
    }),
    publicRoute({
      name: "Snapshot.prices",
      method: "GET",
      path: FUEL_FINDER_V1_3.pricesPath,
      service: SERVICE,
      strictQuery: true,
      query: PageQuery,
      handler: ({ query }) => {
        const request = toPageRequest(query);
        return Effect.flatMap(client.prices(request), (page) => pageReply(request.batch, page, encodeFuelPrices));
      },
    }),
  ];
}
