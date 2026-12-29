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

/** Each station is held twice: by its map tile for searches, and by its region for spreads. */
export type ShardKey = TileKey | `region:${UkRegion}`;

/** The RPC surface of one `SpatialTileIndex` object. */
export interface Shard {
  upsert(listings: readonly ForecourtListing[]): Promise<HeraRpcResult<{ readonly pricesChanged: number }>>;
  stations(query: { readonly fuel: FuelGrade }): Promise<HeraRpcResult<readonly PricedStation[]>>;
  samples(query: { readonly fuel: FuelGrade }): Promise<HeraRpcResult<readonly PriceSample[]>>;
}
export type ShardLookup = (key: ShardKey) => Shard;
