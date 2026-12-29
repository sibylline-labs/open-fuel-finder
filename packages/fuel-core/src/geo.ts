/** Distances, postcode districts and the tile grid. Distances are whole metres. */
import { POSTCODE_DISTRICTS } from "./postcode-districts.ts";

export interface GeoPoint {
  /** Degrees north. */
  readonly latitude: number;
  /** Degrees east, so negative for most of the UK. */
  readonly longitude: number;
}

export type UkRegion = keyof typeof POSTCODE_DISTRICTS;
export const UK_REGIONS = Object.keys(POSTCODE_DISTRICTS) as readonly UkRegion[];

export interface PostcodeDistrict extends GeoPoint {
  readonly district: string;
  readonly region: UkRegion;
}

/** `tile:<row>:<column>`, a half-degree cell counted from 0°N 0°E. */
export type TileKey = `tile:${number}:${number}`;

const EARTH_RADIUS_METRES = 6_371_009;
const RADIANS = Math.PI / 180;
const TILES_PER_DEGREE = 2;
/** Gap between the circles that cover a route. */
const ROUTE_STEP_METRES = 20_000;

/** Unrounded great-circle distance as an angle at the Earth's centre. */
function angleBetween(a: GeoPoint, b: GeoPoint): number {
  const sinLatitude = Math.sin(((b.latitude - a.latitude) * RADIANS) / 2);
  const sinLongitude = Math.sin(((b.longitude - a.longitude) * RADIANS) / 2);
  const h =
    sinLatitude ** 2 +
    Math.cos(a.latitude * RADIANS) * Math.cos(b.latitude * RADIANS) * sinLongitude ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Straight-line (Haversine) distance. */
export function haversineMetres(a: GeoPoint, b: GeoPoint): number {
  return Math.round(angleBetween(a, b) * EARTH_RADIUS_METRES);
}

/**
 * Estimated driving distance for a straight-line one: 1.3 times as far, rounded up. Without it a
 * detour looks cheaper than it is.
 */
export function estimateRoadMetres(straightLineMetres: number): number {
  return Math.ceil((straightLineMetres * 13) / 10);
}

export function milesToMetres(miles: number): number {
  return Math.round(miles * 1609.344);
}

function bearing(from: GeoPoint, to: GeoPoint): number {
  const turn = (to.longitude - from.longitude) * RADIANS;
  const fromLatitude = from.latitude * RADIANS;
  const toLatitude = to.latitude * RADIANS;
  return Math.atan2(
    Math.sin(turn) * Math.cos(toLatitude),
    Math.cos(fromLatitude) * Math.sin(toLatitude) -
      Math.sin(fromLatitude) * Math.cos(toLatitude) * Math.cos(turn),
  );
}

/** Shortest distance from `point` to the great-circle line between `from` and `to`. */
export function metresFromRoute(point: GeoPoint, from: GeoPoint, to: GeoPoint): number {
  const distance = angleBetween(from, point);
  const angle = bearing(from, point) - bearing(from, to);
  const along = Math.atan2(Math.sin(distance) * Math.cos(angle), Math.cos(distance));
  if (along <= 0) return haversineMetres(from, point);
  if (along >= angleBetween(from, to)) return haversineMetres(to, point);
  return Math.round(Math.abs(Math.asin(Math.sin(distance) * Math.sin(angle))) * EARTH_RADIUS_METRES);
}

function pointAlong(from: GeoPoint, to: GeoPoint, fraction: number): GeoPoint {
  const total = angleBetween(from, to);
  if (total === 0) return from;
  const a = Math.sin((1 - fraction) * total) / Math.sin(total);
  const b = Math.sin(fraction * total) / Math.sin(total);
  const vector = ({ latitude, longitude }: GeoPoint) => {
    const ring = Math.cos(latitude * RADIANS);
    return [
      ring * Math.cos(longitude * RADIANS),
      ring * Math.sin(longitude * RADIANS),
      Math.sin(latitude * RADIANS),
    ] as const;
  };
  const [fromX, fromY, fromZ] = vector(from);
  const [toX, toY, toZ] = vector(to);
  const x = a * fromX + b * toX;
  const y = a * fromY + b * toY;
  const z = a * fromZ + b * toZ;
  return {
    latitude: Math.atan2(z, Math.hypot(x, y)) / RADIANS,
    longitude: Math.atan2(y, x) / RADIANS,
  };
}

const cell = (degrees: number): number => Math.floor(degrees * TILES_PER_DEGREE);

export function tileOf(point: GeoPoint): TileKey {
  return `tile:${cell(point.latitude)}:${cell(point.longitude)}`;
}

/** Every tile that holds a point within `radiusMetres` of `centre`, and possibly a few that do not. */
export function tilesWithin(centre: GeoPoint, radiusMetres: number): readonly TileKey[] {
  // A metre over, because distances round to the nearest metre.
  const angle = (radiusMetres + 1) / EARTH_RADIUS_METRES;
  const latitudeSpan = angle / RADIANS;
  const longitudeSpan =
    Math.asin(Math.min(1, Math.sin(angle) / Math.cos(centre.latitude * RADIANS))) / RADIANS;
  const tiles: TileKey[] = [];
  for (let row = cell(centre.latitude - latitudeSpan); row <= cell(centre.latitude + latitudeSpan); row++) {
    for (
      let column = cell(centre.longitude - longitudeSpan);
      column <= cell(centre.longitude + longitudeSpan);
      column++
    ) {
      tiles.push(`tile:${row}:${column}`);
    }
  }
  return tiles;
}

/** Every tile that holds a point within `corridorMetres` of the line between `from` and `to`. */
export function tilesAlong(from: GeoPoint, to: GeoPoint, corridorMetres: number): readonly TileKey[] {
  const steps = Math.max(1, Math.ceil(haversineMetres(from, to) / ROUTE_STEP_METRES));
  const tiles = new Set<TileKey>();
  for (let step = 0; step <= steps; step++) {
    const centre = pointAlong(from, to, step / steps);
    // No point on the line is more than half a step from a centre.
    for (const tile of tilesWithin(centre, corridorMetres + ROUTE_STEP_METRES / 2)) tiles.add(tile);
  }
  return [...tiles];
}

let districts: ReadonlyMap<string, PostcodeDistrict> | undefined;

function districtIndex(): ReadonlyMap<string, PostcodeDistrict> {
  districts ??= new Map(
    UK_REGIONS.flatMap((region) =>
      POSTCODE_DISTRICTS[region].split(",").map((entry) => {
        const [district = "", latitude, longitude] = entry.split(" ");
        return [
          district,
          { district, region, latitude: Number(latitude) / 1000, longitude: Number(longitude) / 1000 },
        ] as const;
      }),
    ),
  );
  return districts;
}

const POSTCODE_RE = /^([A-Z]{1,2}\d[A-Z\d]?)(?:\d[A-Z]{2})?$/;

/** The district of a full postcode (`CF10 1EP`) or of a district on its own (`CF10`). */
export function findPostcodeDistrict(postcode: string): PostcodeDistrict | null {
  const match = POSTCODE_RE.exec(postcode.toUpperCase().replaceAll(/\s/g, ""));
  return match ? (districtIndex().get(match[1]!) ?? null) : null;
}
