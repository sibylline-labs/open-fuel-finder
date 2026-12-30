/** What the index accepts, and what its objects answer. */
import * as Schema from "effect/Schema";
import type { HeraRpcResult } from "@sibylline-labs/hera";
import type {
  FuelGrade,
  PriceSample,
  TenthsPpl,
  TileKey,
  UkRegion,
} from "@open-fuel-finder/fuel-core";

export const SERVICE = "open-fuel-finder-search";

const Fuel = Schema.Literals(["E10", "E5", "B7_STANDARD", "B7_PREMIUM", "B10", "HVO"]);
export const FuelQuery = Schema.Struct({ fuel: Fuel });
export type FuelQuery = typeof FuelQuery.Type;

const text = (max: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max));
const between = (minimum: number, maximum: number) =>
  Schema.Finite.check(Schema.isBetween({ minimum, maximum }));

/** The United Kingdom, Rockall aside. */
export const UkLatitude = between(49.8, 60.9);
export const UkLongitude = between(-8.7, 1.8);

/** One forecourt as a feed reports it. */
export const ForecourtListing = Schema.Struct({
  nodeId: text(128),
  tradingName: text(200),
  brand: text(100),
  postcode: text(10),
  latitude: UkLatitude,
  longitude: UkLongitude,
  isMotorway: Schema.Boolean,
  isSupermarket: Schema.Boolean,
  prices: Schema.Array(
    Schema.Struct({
      fuelType: Fuel,
      priceTenthsPpl: Schema.Int.check(Schema.isBetween({ minimum: 500, maximum: 5000 })),
      priceLastUpdatedIso: Schema.String.check(
        Schema.isMaxLength(40),
        Schema.makeFilter((iso: string) => !Number.isNaN(Date.parse(iso)), { expected: "an ISO 8601 time" }),
      ),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
});
export type ForecourtListing = typeof ForecourtListing.Type;

export const MAX_LISTINGS = 500;
export const ListingBatch = Schema.Array(ForecourtListing).check(Schema.isMaxLength(MAX_LISTINGS));
export const RemovalBatch = Schema.Array(text(128)).check(Schema.isMaxLength(MAX_LISTINGS));

/** Retires open-feed stations last seen before this time, or every one when null. */
export const RetireRequest = Schema.Struct({ lastSeenBeforeMs: Schema.NullOr(Schema.Int) });
export type RetireRequest = typeof RetireRequest.Type;

/** A station selling the fuel that was asked for. */
export interface PricedStation {
  readonly nodeId: string;
  readonly tradingName: string;
  readonly brand: string;
  readonly postcode: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly isMotorway: boolean;
  readonly isSupermarket: boolean;
  readonly priceTenthsPpl: TenthsPpl;
  readonly priceLastUpdatedIso: string;
}

/**
 * Each station is held twice: by its map tile for searches, and by its region for spreads. A
 * directory shard remembers which two, so a station that moves or closes can be taken out of them.
 */
export type ShardKey = TileKey | `region:${UkRegion}` | `directory:${number}`;
export const DIRECTORY_SHARDS = 16;

/** Where one station is held. `region` is null when its postcode district is unknown. */
export interface Placement {
  readonly nodeId: string;
  readonly tile: TileKey;
  readonly region: UkRegion | null;
  /** The newest price time of the listing that put it there. */
  readonly updatedMs: number;
}

/** The RPC surface of one `SpatialTileIndex` object. */
export interface Shard {
  upsert(listings: readonly ForecourtListing[]): Promise<HeraRpcResult<{ readonly pricesChanged: number }>>;
  stations(query: { readonly fuel: FuelGrade }): Promise<HeraRpcResult<readonly PricedStation[]>>;
  samples(query: { readonly fuel: FuelGrade }): Promise<HeraRpcResult<readonly PriceSample[]>>;
  remove(nodeIds: readonly string[]): Promise<HeraRpcResult<{ readonly removed: number }>>;
  placements(nodeIds: readonly string[]): Promise<HeraRpcResult<readonly Placement[]>>;
  /** The open-feed stations this directory holds that were last seen before the time given. */
  openFeedIds(query: RetireRequest): Promise<HeraRpcResult<readonly string[]>>;
  /** Records each placement, or forgets the station when given only its id. */
  place(changes: readonly (Placement | string)[]): Promise<HeraRpcResult<void>>;
}
export type ShardLookup = (key: ShardKey) => Shard;
