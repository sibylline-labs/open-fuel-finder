import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Hera } from "@sibylline-labs/hera";
import { isOpenFeedNodeId, segmentOf, tenthsPpl, UK_REGIONS } from "@open-fuel-finder/fuel-core";
import {
  FuelQuery,
  ListingBatch,
  RemovalBatch,
  RetireRequest,
  type Placement,
  type PricedStation,
  type Shard,
  type ShardKey,
} from "./contract.ts";

const SHARD = "spatial-tile-index";

const StationRow = Schema.Struct({
  node_id: Schema.String,
  trading_name: Schema.String,
  brand: Schema.String,
  postcode: Schema.String,
  latitude: Schema.Finite,
  longitude: Schema.Finite,
  is_motorway: Schema.Int,
  is_supermarket: Schema.Int,
  price_tenths_ppl: Schema.Int,
  updated_ms: Schema.Int,
});

function toStation(row: typeof StationRow.Type): PricedStation {
  return {
    nodeId: row.node_id,
    tradingName: row.trading_name,
    brand: row.brand,
    postcode: row.postcode,
    latitude: row.latitude,
    longitude: row.longitude,
    isMotorway: row.is_motorway === 1,
    isSupermarket: row.is_supermarket === 1,
    priceTenthsPpl: tenthsPpl(row.price_tenths_ppl),
    priceLastUpdatedIso: new Date(row.updated_ms).toISOString(),
  };
}

function isShardKey(name: string): name is ShardKey {
  return /^(tile:-?\d+:-?\d+|directory:\d+)$/.test(name) || UK_REGIONS.some((region) => name === `region:${region}`);
}

const PlacementRow = Schema.Struct({
  node_id: Schema.String,
  tile: Schema.String,
  region: Schema.NullOr(Schema.String),
  updated_ms: Schema.Int,
});

/**
 * The stations of one map tile or one region. Public data that belongs to no organisation, so it is
 * keyed by place. Only a newer submission replaces a price; one at least as new replaces the station's
 * details, so a corrected name or location lands without a price change.
 */
export class SpatialTileIndex
  extends Hera.KeyedDurableObject.configure<object, ShardKey>({
    service: SHARD,
    key: (name) => (name !== undefined && isShardKey(name) ? Option.some(name) : Option.none()),
    migrations: [
      {
        version: 1,
        name: "001_stations",
        sql: [
          `CREATE TABLE stations (
            node_id TEXT PRIMARY KEY,
            trading_name TEXT NOT NULL,
            brand TEXT NOT NULL,
            postcode TEXT NOT NULL,
            latitude REAL NOT NULL,
            longitude REAL NOT NULL,
            is_motorway INTEGER NOT NULL,
            is_supermarket INTEGER NOT NULL,
            updated_ms INTEGER NOT NULL
          ) WITHOUT ROWID`,
          `CREATE TABLE prices (
            fuel TEXT NOT NULL,
            node_id TEXT NOT NULL,
            price_tenths_ppl INTEGER NOT NULL,
            updated_ms INTEGER NOT NULL,
            PRIMARY KEY (fuel, node_id)
          ) WITHOUT ROWID`,
        ],
      },
      {
        version: 2,
        name: "002_placements",
        sql: [
          `CREATE TABLE placements (
            node_id TEXT PRIMARY KEY,
            tile TEXT NOT NULL,
            region TEXT,
            updated_ms INTEGER NOT NULL
          ) WITHOUT ROWID`,
        ],
      },
    ],
  })
  implements Shard
{
  upsert(listings: Parameters<Shard["upsert"]>[0]) {
    const { db } = this;
    return Hera.rpcMethod({
      name: "upsert",
      service: SHARD,
      input: ListingBatch,
      handler: (batch) =>
        db.transactSync(function* (tx) {
          let pricesChanged = 0;
          for (const listing of batch) {
            const prices = listing.prices.map((price) => ({
              ...price,
              updatedMs: Date.parse(price.priceLastUpdatedIso),
            }));
            yield* tx.exec(
              `INSERT INTO stations VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT (node_id) DO UPDATE SET
                 trading_name = excluded.trading_name, brand = excluded.brand, postcode = excluded.postcode,
                 latitude = excluded.latitude, longitude = excluded.longitude,
                 is_motorway = excluded.is_motorway, is_supermarket = excluded.is_supermarket,
                 updated_ms = excluded.updated_ms
               WHERE excluded.updated_ms >= stations.updated_ms`,
              [
                listing.nodeId,
                listing.tradingName,
                listing.brand,
                listing.postcode,
                listing.latitude,
                listing.longitude,
                Number(listing.isMotorway),
                Number(listing.isSupermarket),
                Math.max(...prices.map(({ updatedMs }) => updatedMs)),
              ],
            );
            for (const { fuelType, priceTenthsPpl, updatedMs } of prices) {
              const { rows } = yield* tx.exec(
                `INSERT INTO prices VALUES (?, ?, ?, ?)
                 ON CONFLICT (fuel, node_id) DO UPDATE SET
                   price_tenths_ppl = excluded.price_tenths_ppl, updated_ms = excluded.updated_ms
                 WHERE excluded.updated_ms > prices.updated_ms
                 RETURNING node_id`,
                [fuelType, listing.nodeId, priceTenthsPpl, updatedMs],
              );
              pricesChanged += rows.length;
            }
          }
          return { pricesChanged };
        }),
    })(listings);
  }

  remove(nodeIds: readonly string[]) {
    const { db } = this;
    return Hera.rpcMethod({
      name: "remove",
      service: SHARD,
      input: RemovalBatch,
      handler: (ids) =>
        db.transactSync(function* (tx) {
          let removed = 0;
          for (const nodeId of ids) {
            yield* tx.exec("DELETE FROM prices WHERE node_id = ?", [nodeId]);
            const { rows } = yield* tx.exec("DELETE FROM stations WHERE node_id = ? RETURNING node_id", [nodeId]);
            removed += rows.length;
          }
          return { removed };
        }),
    })(nodeIds);
  }

  placements(nodeIds: readonly string[]) {
    return Hera.rpcMethod({
      name: "placements",
      service: SHARD,
      input: RemovalBatch,
      handler: (ids) => {
        if (!this.isInitialized()) return Effect.succeed([]);
        const rows = this.db.query(
          "SELECT * FROM placements WHERE node_id IN (SELECT value FROM json_each(?))",
          [JSON.stringify(ids)],
          PlacementRow,
        );
        return Effect.map(rows, (found) =>
          found.map(
            (row) =>
              ({
                nodeId: row.node_id,
                tile: row.tile as Placement["tile"],
                region: row.region as Placement["region"],
                updatedMs: row.updated_ms,
              }) satisfies Placement,
          ),
        );
      },
    })(nodeIds);
  }

  openFeedIds(query: RetireRequest) {
    return Hera.rpcMethod({
      name: "openFeedIds",
      service: SHARD,
      input: RetireRequest,
      handler: ({ lastSeenBeforeMs }) => {
        if (!this.isInitialized()) return Effect.succeed([]);
        const rows = this.db.query(
          "SELECT * FROM placements WHERE updated_ms < ?",
          [lastSeenBeforeMs ?? Number.MAX_SAFE_INTEGER],
          PlacementRow,
        );
        return Effect.map(rows, (found) => found.map((row) => row.node_id).filter(isOpenFeedNodeId));
      },
    })(query);
  }

  place(changes: readonly (Placement | string)[]) {
    const { db } = this;
    return Hera.rpcMethod({
      name: "place",
      service: SHARD,
      handler: () =>
        db.transactSync(function* (tx) {
          for (const change of changes) {
            if (typeof change === "string") {
              yield* tx.exec("DELETE FROM placements WHERE node_id = ?", [change]);
              continue;
            }
            yield* tx.exec(
              "INSERT OR REPLACE INTO placements VALUES (?, ?, ?, ?)",
              [change.nodeId, change.tile, change.region, change.updatedMs],
            );
          }
        }),
    })();
  }

  stations(query: FuelQuery) {
    return Hera.rpcMethod({
      name: "stations",
      service: SHARD,
      input: FuelQuery,
      handler: ({ fuel }) => this.#selling(fuel),
    })(query);
  }

  samples(query: FuelQuery) {
    return Hera.rpcMethod({
      name: "samples",
      service: SHARD,
      input: FuelQuery,
      handler: ({ fuel }) =>
        Effect.map(this.#selling(fuel), (stations) =>
          stations.map((station) => ({
            segment: segmentOf(station),
            priceTenthsPpl: station.priceTenthsPpl,
          })),
        ),
    })(query);
  }

  #selling(fuel: FuelQuery["fuel"]) {
    // An object nothing was written to has no tables, and a read must not create them.
    if (!this.isInitialized()) return Effect.succeed([]);
    const rows = this.db.query(
      `SELECT s.node_id, s.trading_name, s.brand, s.postcode, s.latitude, s.longitude,
              s.is_motorway, s.is_supermarket, p.price_tenths_ppl, p.updated_ms
       FROM prices p JOIN stations s ON s.node_id = p.node_id
       WHERE p.fuel = ? ORDER BY p.node_id`,
      [fuel],
      StationRow,
    );
    return Effect.map(rows, (found) => found.map(toStation));
  }
}
