/** Public read-only routes. No `cloudflare:workers` import, so they run under any router. */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HeraError, fn as heraFn } from "@sibylline-labs/hera/core";
import { publicRoute } from "@sibylline-labs/hera/routes";
import {
  estimateRoadMetres,
  findPostcodeDistrict,
  haversineMetres,
  metresFromRoute,
  milesToMetres,
  rankFuelStops,
  summariseSpread,
  tilesAlong,
  tilesWithin,
  UK_REGIONS,
  type CostedFuelStop,
  type FillUp,
  type FuelGrade,
  type GeoPoint,
  type TileKey,
  type UkRegion,
} from "@open-fuel-finder/fuel-core";
import {
  FuelQuery,
  SERVICE,
  UkLatitude,
  UkLongitude,
  type PricedStation,
  type ShardLookup,
} from "./contract.ts";
import { callShard, SHARD_CONCURRENCY } from "./index-stations.ts";

export class PlaceNotFoundError extends HeraError.define("PlaceNotFoundError", {
  code: "not_found",
  status: 404,
  publicMessage: "No UK postcode district matches that place",
  fields: { place: Schema.String },
}) {}

const COORDINATES_RE = /^(-?\d{1,2}(?:\.\d{1,7})?),(-?\d{1,2}(?:\.\d{1,7})?)$/;
const isLatitude = Schema.is(UkLatitude);
const isLongitude = Schema.is(UkLongitude);

function parseCoordinates(place: string): GeoPoint | null {
  const [, latitude, longitude] = COORDINATES_RE.exec(place) ?? [];
  const point = { latitude: Number(latitude), longitude: Number(longitude) };
  return isLatitude(point.latitude) && isLongitude(point.longitude) ? point : null;
}

/** `51.48,-3.18` inside the UK, a full postcode, or a postcode district. */
const Place = Schema.String.check(
  Schema.makeFilter(
    (text: string) =>
      parseCoordinates(text) !== null || /^[A-Za-z]{1,2}\d[A-Za-z\d]?\s?(\d[A-Za-z]{2})?$/.test(text),
    { expected: "a UK postcode or latitude,longitude" },
  ),
);

const wholeNumber = (min: number, max: number) =>
  Schema.String.check(
    Schema.makeFilter(
      (text: string) => /^\d{1,3}$/.test(text) && Number(text) >= min && Number(text) <= max,
      { expected: `a whole number from ${min} to ${max}` },
    ),
  );
/** Up to one decimal place, and not zero. */
const Economy = Schema.String.check(Schema.isPattern(/^(?!0+(?:\.0)?$)\d{1,3}(?:\.\d)?$/));

const DEFAULT_LITRES = 40;
const DEFAULT_MPG = "40";
const DEFAULT_LIMIT = 10;
const DEFAULT_RADIUS_MILES = 5;
const DEFAULT_CORRIDOR_MILES = 2;
/** A full tank in a family car. */
const DEFAULT_SPREAD_LITRES = 55;

const fillFields = {
  ...FuelQuery.fields,
  litres: Schema.optionalKey(wholeNumber(1, 200)),
  mpg: Schema.optionalKey(Economy),
  l100km: Schema.optionalKey(Economy),
  limit: Schema.optionalKey(wholeNumber(1, 50)),
};

function toTenths(text: string): number {
  const [whole = "0", tenth = "0"] = text.split(".");
  return Number(whole) * 10 + Number(tenth);
}

const readFill = heraFn("Search.readFill")(function* (query: {
  readonly litres?: string;
  readonly mpg?: string;
  readonly l100km?: string;
}) {
  if (query.mpg !== undefined && query.l100km !== undefined) {
    return yield* HeraError.badRequest("Give mpg or l100km, not both");
  }
  const fill: FillUp = {
    litres: Number(query.litres ?? DEFAULT_LITRES),
    economy:
      query.l100km === undefined
        ? { unit: "mpg", tenths: toTenths(query.mpg ?? DEFAULT_MPG) }
        : { unit: "l/100km", tenths: toTenths(query.l100km) },
  };
  return fill;
});

const locate = heraFn("Search.locate")(function* (place: string) {
  const point = parseCoordinates(place);
  if (point) return { ...point, precision: "exact" as const };
  const found = findPostcodeDistrict(place);
  if (!found) return yield* new PlaceNotFoundError({ place });
  const { district, latitude, longitude } = found;
  return { latitude, longitude, precision: "postcode-district" as const, district };
});

type Origin = Effect.Success<ReturnType<typeof locate>>;

/** CC BY 4.0 asks for credit wherever the district centres are used. */
function attribution(...origins: readonly Origin[]) {
  return origins.some(({ precision }) => precision === "postcode-district")
    ? { attribution: "Postcode district centres: GeoNames (geonames.org), CC BY 4.0" }
    : {};
}

/** Stations selling `fuel` in any of the tiles, once each: one whose location moved can be in two. */
const stationsIn = heraFn("Search.stationsIn")(function* (
  shards: ShardLookup,
  tiles: readonly TileKey[],
  fuel: FuelGrade,
) {
  const found = yield* Effect.forEach(tiles, (tile) => callShard(shards, tile).stations({ fuel }), {
    concurrency: SHARD_CONCURRENCY,
  });
  const newest = new Map<string, PricedStation>();
  for (const station of found.flat()) {
    const held = newest.get(station.nodeId);
    if (!held || station.priceLastUpdatedIso > held.priceLastUpdatedIso) newest.set(station.nodeId, station);
  }
  return [...newest.values()];
});

interface NearbyStation extends PricedStation {
  readonly straightLineMetres: number;
}

function stopBody({ station, ...costs }: CostedFuelStop<NearbyStation>) {
  return { ...station, ...costs };
}

function rankedBody(
  stations: readonly NearbyStation[],
  driveMetres: (station: NearbyStation) => number,
  fill: FillUp,
  limit: string | undefined,
) {
  const ranked = rankFuelStops(
    stations.map((station) => ({
      station,
      priceTenthsPpl: station.priceTenthsPpl,
      driveMetres: driveMetres(station),
    })),
    fill,
  );
  return {
    fill,
    distances: "Driving distance is estimated as 1.3 times the straight line",
    stationsFound: stations.length,
    baseline: ranked && stopBody(ranked.baseline),
    stations: ranked?.stops.slice(0, Number(limit ?? DEFAULT_LIMIT)).map(stopBody) ?? [],
  };
}

export function makeSearchRoutes(shards: ShardLookup) {
  const nearby = publicRoute({
    name: "Search.nearby",
    method: "GET",
    path: "/v1/fuel/nearby",
    service: SERVICE,
    strictQuery: true,
    query: Schema.Struct({
      ...fillFields,
      near: Place,
      radiusMiles: Schema.optionalKey(wholeNumber(1, 25)),
    }),
    handler: ({ query }) =>
      heraFn("Search.findNearby")(function* () {
        const fill = yield* readFill(query);
        const origin = yield* locate(query.near);
        const radius = milesToMetres(Number(query.radiusMiles ?? DEFAULT_RADIUS_MILES));
        const held = yield* stationsIn(shards, tilesWithin(origin, radius), query.fuel);
        const stations = held
          .map((station) => ({ ...station, straightLineMetres: haversineMetres(origin, station) }))
          .filter(({ straightLineMetres }) => straightLineMetres <= radius);
        return {
          fuel: query.fuel,
          origin,
          ...rankedBody(
            stations,
            ({ straightLineMetres }) => 2 * estimateRoadMetres(straightLineMetres),
            fill,
            query.limit,
          ),
          ...attribution(origin),
        };
      })(),
  });

  const alongRoute = publicRoute({
    name: "Search.alongRoute",
    method: "GET",
    path: "/v1/fuel/along-route",
    service: SERVICE,
    strictQuery: true,
    query: Schema.Struct({
      ...fillFields,
      from: Place,
      to: Place,
      corridorMiles: Schema.optionalKey(wholeNumber(1, 10)),
    }),
    handler: ({ query }) =>
      heraFn("Search.findAlongRoute")(function* () {
        const fill = yield* readFill(query);
        const from = yield* locate(query.from);
        const to = yield* locate(query.to);
        const corridor = milesToMetres(Number(query.corridorMiles ?? DEFAULT_CORRIDOR_MILES));
        const held = yield* stationsIn(shards, tilesAlong(from, to, corridor), query.fuel);
        const stations = held
          .map((station) => ({ ...station, straightLineMetres: metresFromRoute(station, from, to) }))
          .filter(({ straightLineMetres }) => straightLineMetres <= corridor);
        const direct = haversineMetres(from, to);
        return {
          fuel: query.fuel,
          from,
          to,
          route: "A straight line between the two places, not a road route",
          ...rankedBody(
            stations,
            (station) =>
              estimateRoadMetres(
                Math.max(0, haversineMetres(from, station) + haversineMetres(station, to) - direct),
              ),
            fill,
            query.limit,
          ),
          ...attribution(from, to),
        };
      })(),
  });

  const spreads = publicRoute({
    name: "Search.spreads",
    method: "GET",
    path: "/v1/fuel/spreads",
    service: SERVICE,
    strictQuery: true,
    query: Schema.Struct({
      ...FuelQuery.fields,
      litres: fillFields.litres,
      region: Schema.optionalKey(Schema.Literals(UK_REGIONS)),
    }),
    handler: ({ query }) =>
      heraFn("Search.findSpreads")(function* () {
        const litres = Number(query.litres ?? DEFAULT_SPREAD_LITRES);
        const regions: readonly UkRegion[] = query.region ? [query.region] : UK_REGIONS;
        const samples = yield* Effect.forEach(
          regions,
          (region) => callShard(shards, `region:${region}`).samples({ fuel: query.fuel }),
          { concurrency: SHARD_CONCURRENCY },
        );
        return {
          fuel: query.fuel,
          litres,
          ...(query.region ? {} : { uk: summariseSpread(samples.flat(), litres) }),
          regions: regions.map((region, index) => ({
            region,
            ...summariseSpread(samples[index] ?? [], litres),
          })),
        };
      })(),
  });

  return [nearby, alongRoute, spreads];
}
