import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Hera } from "@sibylline-labs/hera";
import type { HeraKeyedSyncTx } from "@sibylline-labs/hera/durable-object";
import { tenthsPpl, type PfsPrice, type PfsPriceRecord } from "@open-fuel-finder/fuel-core";
import {
  BreachQuery,
  DEFAULT_PRUNE_LIMIT,
  ForecourtDetails,
  Fuel,
  PageRequest,
  Registration,
  RetentionPolicy,
  SERVICE,
  Submission,
  type Page,
  type Registry,
  type RegistrationOutcome,
  type ReportOutcome,
  type RetentionOutcome,
  type SlaBreach,
} from "./contract.ts";
import { judge, PAGE_SIZE, type Held } from "./rules.ts";

/** One object holds the whole national register, so every page reads one consistent store. */
export const REGISTRY_KEY = "uk";
type RegistryKey = typeof REGISTRY_KEY;

const HeldRow = Schema.Struct({
  registered_at: Schema.Int,
  published_reported_at: Schema.NullOr(Schema.Int),
  same_price: Schema.NullOr(Schema.Int),
  same_change: Schema.NullOr(Schema.Int),
  change_reported: Schema.Int,
});

const StationRow = Schema.Struct({
  node_id: Schema.String,
  trading_name: Schema.String,
  brand: Schema.String,
  postcode: Schema.String,
  latitude: Schema.Finite,
  longitude: Schema.Finite,
  is_motorway: Schema.Int,
  is_supermarket: Schema.Int,
  closure: ForecourtDetails.fields.closure,
});

const QuoteRow = Schema.Struct({
  node_id: Schema.String,
  trading_name: Schema.String,
  fuel_type: Fuel,
  price_tenths: Schema.Int,
  reported_at: Schema.Int,
  pump_changed_at: Schema.Int,
});

const BreachRow = Schema.Struct({
  ...QuoteRow.fields,
  seq: Schema.Int,
  received_at: Schema.Int,
  late_minutes: Schema.Int,
  mandate_id: Schema.String,
});

const iso = (epochMs: number) => new Date(epochMs).toISOString();
const DAY_MS = 24 * 60 * 60 * 1000;
const CountRow = Schema.Struct({ total: Schema.Int });

/** The mandate allowing the highest price at each forecourt. */
function mandatesByNode(mandates: Submission["mandates"]) {
  const byNode = new Map<string, Submission["mandates"][number]>();
  for (const mandate of mandates) {
    const held = byNode.get(mandate.nodeId);
    if (!held || mandate.maxPplTenths > held.maxPplTenths) byNode.set(mandate.nodeId, mandate);
  }
  return byNode;
}

/**
 * The national register of forecourts, their published prices and every report received.
 *
 * A report, its lateness and the price it publishes commit in one transaction. Forecourts are never
 * deleted and keep their registration number, which is what holds pages still while prices change.
 */
export class ForecourtRegistry
  extends Hera.KeyedDurableObject.configure<object, RegistryKey>({
    service: SERVICE,
    key: (name) => (name === REGISTRY_KEY ? Option.some(name) : Option.none()),
    migrations: [
      {
        version: 1,
        name: "001_registry",
        sql: [
          `CREATE TABLE forecourts (
            ordinal INTEGER PRIMARY KEY,
            node_id TEXT NOT NULL UNIQUE,
            trading_name TEXT NOT NULL,
            brand TEXT NOT NULL,
            postcode TEXT NOT NULL,
            latitude REAL NOT NULL,
            longitude REAL NOT NULL,
            is_motorway INTEGER NOT NULL,
            is_supermarket INTEGER NOT NULL,
            closure TEXT NOT NULL,
            registered_at INTEGER NOT NULL,
            details_published_at INTEGER NOT NULL,
            prices_published_at INTEGER
          )`,
          `CREATE TABLE quotes (
            node_id TEXT NOT NULL,
            fuel_type TEXT NOT NULL,
            price_tenths INTEGER NOT NULL,
            reported_at INTEGER NOT NULL,
            pump_changed_at INTEGER NOT NULL,
            PRIMARY KEY (node_id, fuel_type)
          ) WITHOUT ROWID`,
          `CREATE TABLE receipts (
            seq INTEGER PRIMARY KEY,
            node_id TEXT NOT NULL,
            fuel_type TEXT NOT NULL,
            price_tenths INTEGER NOT NULL,
            reported_at INTEGER NOT NULL,
            pump_changed_at INTEGER NOT NULL,
            received_at INTEGER NOT NULL,
            late_minutes INTEGER,
            mandate_id TEXT NOT NULL,
            UNIQUE (node_id, fuel_type, reported_at)
          )`,
          `CREATE INDEX receipts_by_change ON receipts (node_id, fuel_type, pump_changed_at, price_tenths)`,
          `CREATE INDEX receipts_late ON receipts (seq) WHERE late_minutes IS NOT NULL`,
          `CREATE TABLE clock (id INTEGER PRIMARY KEY CHECK (id = 1), last_ms INTEGER NOT NULL)`,
        ],
      },
    ],
    // A page may scan the whole register, so only a scan well past it is news.
    sqlCost: { thresholds: { rowsRead: 100_000, rowsWritten: 10_000 } },
  })
  implements Registry
{
  register(input: Registration) {
    const { db } = this;
    return Hera.rpcMethod({
      name: "register",
      service: SERVICE,
      input: Registration,
      handler: ({ mandates, forecourts }) => {
        const wallClockMs = this.now();
        const covered = mandatesByNode(mandates);
        return db.transactSync(function* (tx) {
          const nowMs = yield* advanceClock(tx, wallClockMs);
          const outcomes: RegistrationOutcome[] = [];
          for (const site of forecourts) {
            if (!covered.has(site.nodeId)) {
              outcomes.push({ outcome: "refused", code: "outside-mandate" });
              continue;
            }
            const { rows } = yield* tx.exec(
              `INSERT INTO forecourts (node_id, trading_name, brand, postcode, latitude, longitude,
                 is_motorway, is_supermarket, closure, registered_at, details_published_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT (node_id) DO UPDATE SET
                 trading_name = excluded.trading_name, brand = excluded.brand, postcode = excluded.postcode,
                 latitude = excluded.latitude, longitude = excluded.longitude,
                 is_motorway = excluded.is_motorway, is_supermarket = excluded.is_supermarket,
                 closure = excluded.closure, details_published_at = excluded.details_published_at
               WHERE (trading_name, brand, postcode, latitude, longitude, is_motorway, is_supermarket, closure)
                 IS NOT (excluded.trading_name, excluded.brand, excluded.postcode, excluded.latitude,
                   excluded.longitude, excluded.is_motorway, excluded.is_supermarket, excluded.closure)
               RETURNING ordinal`,
              [
                site.nodeId,
                site.tradingName,
                site.brand,
                site.postcode,
                site.latitude,
                site.longitude,
                Number(site.isMotorway),
                Number(site.isSupermarket),
                site.closure,
                nowMs,
                nowMs,
              ],
            );
            outcomes.push({ outcome: rows.length === 0 ? "unchanged" : "saved" });
          }
          return outcomes;
        });
      },
    })(input);
  }

  submit(input: Submission) {
    const { db } = this;
    return Hera.rpcMethod({
      name: "submit",
      service: SERVICE,
      input: Submission,
      handler: ({ mandates, reports }) => {
        const wallClockMs = this.now();
        const covered = mandatesByNode(mandates);
        return db.transactSync(function* (tx) {
          const receivedAtMs = yield* advanceClock(tx, wallClockMs);
          const outcomes: ReportOutcome[] = [];
          for (const report of reports) {
            const { nodeId, fuelType, priceTenthsPpl, reportedAtMs, pumpChangedAtMs } = report;
            const mandate = covered.get(nodeId);
            if (!mandate) {
              outcomes.push({ outcome: "refused", code: "outside-mandate" });
              continue;
            }
            const judgement = judge(report, yield* heldFor(tx, report), receivedAtMs);
            if (judgement.kind === "refused") {
              outcomes.push({ outcome: "refused", code: judgement.code });
              continue;
            }
            if (priceTenthsPpl > mandate.maxPplTenths) {
              outcomes.push({ outcome: "refused", code: "above-mandate-price" });
              continue;
            }
            if (judgement.kind === "duplicate") {
              outcomes.push({ outcome: "duplicate" });
              continue;
            }
            const { publishes, lateMinutes } = judgement;
            yield* tx.exec(
              `INSERT INTO receipts (node_id, fuel_type, price_tenths, reported_at, pump_changed_at,
                 received_at, late_minutes, mandate_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                nodeId,
                fuelType,
                priceTenthsPpl,
                reportedAtMs,
                pumpChangedAtMs,
                receivedAtMs,
                lateMinutes,
                mandate.mandateId,
              ],
            );
            if (publishes) {
              yield* tx.exec(
                `INSERT INTO quotes VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT (node_id, fuel_type) DO UPDATE SET
                   price_tenths = excluded.price_tenths, reported_at = excluded.reported_at,
                   pump_changed_at = excluded.pump_changed_at`,
                [nodeId, fuelType, priceTenthsPpl, reportedAtMs, pumpChangedAtMs],
              );
              yield* tx.exec("UPDATE forecourts SET prices_published_at = ? WHERE node_id = ?", [
                receivedAtMs,
                nodeId,
              ]);
            }
            outcomes.push({ outcome: publishes ? "published" : "superseded", lateMinutes });
          }
          return outcomes;
        });
      },
    })(input);
  }

  stations(page: PageRequest) {
    return Hera.rpcMethod({
      name: "stations",
      service: SERVICE,
      input: PageRequest,
      handler: ({ batch, effectiveStartMs }) =>
        this.#page(
          this.db.query(
            `SELECT node_id, trading_name, brand, postcode, latitude, longitude, is_motorway, is_supermarket, closure
             FROM forecourts WHERE details_published_at >= ? ORDER BY ordinal LIMIT ? OFFSET ?`,
            [effectiveStartMs ?? 0, PAGE_SIZE, (batch - 1) * PAGE_SIZE],
            StationRow,
          ),
          (rows): readonly ForecourtDetails[] =>
            rows.map((row) => ({
              nodeId: row.node_id,
              tradingName: row.trading_name,
              brand: row.brand,
              postcode: row.postcode,
              latitude: row.latitude,
              longitude: row.longitude,
              isMotorway: row.is_motorway === 1,
              isSupermarket: row.is_supermarket === 1,
              closure: row.closure,
            })),
        ),
    })(page);
  }

  prices(page: PageRequest) {
    return Hera.rpcMethod({
      name: "prices",
      service: SERVICE,
      input: PageRequest,
      handler: ({ batch, effectiveStartMs }) =>
        this.#page(
          this.db.query(
            `WITH page AS (
               SELECT ordinal, node_id, trading_name FROM forecourts
               WHERE prices_published_at >= ? ORDER BY ordinal LIMIT ? OFFSET ?
             )
             SELECT page.node_id, page.trading_name, q.fuel_type, q.price_tenths, q.reported_at, q.pump_changed_at
             FROM page JOIN quotes q ON q.node_id = page.node_id
             ORDER BY page.ordinal, q.fuel_type`,
            [effectiveStartMs ?? 0, PAGE_SIZE, (batch - 1) * PAGE_SIZE],
            QuoteRow,
          ),
          toPriceRecords,
        ),
    })(page);
  }

  breaches(query: BreachQuery) {
    return Hera.rpcMethod({
      name: "breaches",
      service: SERVICE,
      input: BreachQuery,
      handler: ({ afterSeq, limit }) => {
        if (!this.isInitialized()) return Effect.succeed({ breaches: [], nextAfterSeq: null });
        const rows = this.db.query(
          `SELECT r.seq, r.node_id, f.trading_name, r.fuel_type, r.price_tenths, r.reported_at, r.pump_changed_at,
                  r.received_at, r.late_minutes, r.mandate_id
           FROM receipts r JOIN forecourts f ON f.node_id = r.node_id
           WHERE r.late_minutes IS NOT NULL AND r.seq > ? ORDER BY r.seq LIMIT ?`,
          [afterSeq, limit],
          BreachRow,
        );
        return Effect.map(rows, (found) => ({
          breaches: found.map(
            (row): SlaBreach => ({
              seq: row.seq,
              nodeId: row.node_id,
              tradingName: row.trading_name,
              fuelType: row.fuel_type,
              priceTenthsPpl: tenthsPpl(row.price_tenths),
              pumpChangedAtIso: iso(row.pump_changed_at),
              reportedAtIso: iso(row.reported_at),
              receivedAtIso: iso(row.received_at),
              lateMinutes: row.late_minutes,
              mandateId: row.mandate_id,
            }),
          ),
          nextAfterSeq: found.length === limit ? (found.at(-1)?.seq ?? null) : null,
        }));
      },
    })(query);
  }

  /**
   * Prunes superseded historical receipt rows past the configured retention windows.
   *
   * Never deletes forecourts, active published quotes, or the receipt matching the currently
   * published quote (preserving duplicate detection on the active price).
   */
  prune(policy: RetentionPolicy) {
    const { db } = this;
    return Hera.rpcMethod({
      name: "prune",
      service: SERVICE,
      input: RetentionPolicy,
      handler: ({ receiptRetentionDays, breachRetentionDays, limit = DEFAULT_PRUNE_LIMIT, dryRun = false }) => {
        if (!this.isInitialized()) {
          return Effect.succeed<RetentionOutcome>({
            prunedReceipts: 0,
            prunedBreaches: 0,
            remainingReceipts: 0,
            remainingBreaches: 0,
            cutoffReceiptIso: null,
            cutoffBreachIso: null,
            dryRun,
          });
        }
        const wallClockMs = this.now();
        return db.transactSync(function* (tx) {
          const nowMs = yield* advanceClock(tx, wallClockMs);
          const cutoffReceiptMs = receiptRetentionDays !== null ? nowMs - receiptRetentionDays * DAY_MS : null;
          const cutoffBreachMs = breachRetentionDays !== null ? nowMs - breachRetentionDays * DAY_MS : null;

          const eligibleOnTime =
            cutoffReceiptMs !== null ? yield* countEligible(tx, false, cutoffReceiptMs) : 0;
          const eligibleBreaches =
            cutoffBreachMs !== null ? yield* countEligible(tx, true, cutoffBreachMs) : 0;

          if (dryRun || (eligibleOnTime === 0 && eligibleBreaches === 0)) {
            return {
              prunedReceipts: 0,
              prunedBreaches: 0,
              remainingReceipts: eligibleOnTime,
              remainingBreaches: eligibleBreaches,
              cutoffReceiptIso: cutoffReceiptMs !== null ? iso(cutoffReceiptMs) : null,
              cutoffBreachIso: cutoffBreachMs !== null ? iso(cutoffBreachMs) : null,
              dryRun,
            } satisfies RetentionOutcome;
          }

          const prunedReceipts =
            cutoffReceiptMs !== null && eligibleOnTime > 0
              ? yield* deleteEligible(tx, false, cutoffReceiptMs, limit)
              : 0;
          const breachBudget = Math.max(0, limit - prunedReceipts);
          const prunedBreaches =
            cutoffBreachMs !== null && eligibleBreaches > 0 && breachBudget > 0
              ? yield* deleteEligible(tx, true, cutoffBreachMs, breachBudget)
              : 0;

          return {
            prunedReceipts,
            prunedBreaches,
            remainingReceipts: eligibleOnTime - prunedReceipts,
            remainingBreaches: eligibleBreaches - prunedBreaches,
            cutoffReceiptIso: cutoffReceiptMs !== null ? iso(cutoffReceiptMs) : null,
            cutoffBreachIso: cutoffBreachMs !== null ? iso(cutoffBreachMs) : null,
            dryRun: false,
          } satisfies RetentionOutcome;
        });
      },
    })(policy);
  }

  /** A page and the clock are read with no write between them, so nothing published later can predate it. */
  #page<Row, A, E>(rows: Effect.Effect<readonly Row[], E>, decode: (rows: readonly Row[]) => readonly A[]) {
    // Before the first registration there are no tables, and a read must not create them.
    if (!this.isInitialized()) return Effect.succeed<Page<A>>({ records: [], nextStartMs: 0 });
    return Effect.zipWith(
      rows,
      this.db.query<{ readonly last_ms: number }>("SELECT last_ms FROM clock"),
      (found, [clock]): Page<A> => ({ records: decode(found), nextStartMs: clock?.last_ms ?? 0 }),
    );
  }
}

/**
 * Moves the registry's clock to `wallClockMs`, or leaves it when that is earlier. Publish times come
 * from here, so a wall clock stepping back cannot date a price before a pull that never saw it.
 */
function* advanceClock(tx: HeraKeyedSyncTx, wallClockMs: number) {
  const { rows } = yield* tx.exec(
    `INSERT INTO clock VALUES (1, ?)
     ON CONFLICT (id) DO UPDATE SET last_ms = MAX(last_ms, excluded.last_ms) RETURNING last_ms`,
    [wallClockMs],
  );
  return Number(rows[0]?.["last_ms"]);
}

function* heldFor(tx: HeraKeyedSyncTx, report: Submission["reports"][number]) {
  const { nodeId, fuelType, priceTenthsPpl, reportedAtMs, pumpChangedAtMs } = report;
  const [row] = yield* tx.query(
    `SELECT f.registered_at, q.reported_at AS published_reported_at,
            r.price_tenths AS same_price, r.pump_changed_at AS same_change,
            EXISTS (SELECT 1 FROM receipts c WHERE c.node_id = f.node_id AND c.fuel_type = ?
                      AND c.pump_changed_at = ? AND c.price_tenths = ?) AS change_reported
     FROM forecourts f
     LEFT JOIN quotes q ON q.node_id = f.node_id AND q.fuel_type = ?
     LEFT JOIN receipts r ON r.node_id = f.node_id AND r.fuel_type = ? AND r.reported_at = ?
     WHERE f.node_id = ?`,
    [fuelType, pumpChangedAtMs, priceTenthsPpl, fuelType, fuelType, reportedAtMs, nodeId],
    HeldRow,
  );
  return {
    registeredAtMs: row?.registered_at ?? null,
    publishedReportedAtMs: row?.published_reported_at ?? null,
    sameInstant:
      row && row.same_price !== null && row.same_change !== null
        ? { priceTenthsPpl: row.same_price, pumpChangedAtMs: row.same_change }
        : null,
    changeAlreadyReported: row?.change_reported === 1,
  } satisfies Held;
}

/** Counts superseded receipts older than `cutoffMs`, excluding any receipt backing a live quote. */
function* countEligible(tx: HeraKeyedSyncTx, isBreach: boolean, cutoffMs: number) {
  const breachClause = isBreach ? "r.late_minutes IS NOT NULL" : "r.late_minutes IS NULL";
  const [row] = yield* tx.query(
    `SELECT COUNT(*) AS total FROM receipts r
     WHERE ${breachClause} AND r.received_at < ?
       AND NOT EXISTS (
         SELECT 1 FROM quotes q
         WHERE q.node_id = r.node_id AND q.fuel_type = r.fuel_type AND q.reported_at = r.reported_at
       )`,
    [cutoffMs],
    CountRow,
  );
  return row?.total ?? 0;
}

/** Deletes up to `limit` oldest eligible superseded receipts and returns the number deleted. */
function* deleteEligible(tx: HeraKeyedSyncTx, isBreach: boolean, cutoffMs: number, limit: number) {
  const breachClause = isBreach ? "r.late_minutes IS NOT NULL" : "r.late_minutes IS NULL";
  const { rows } = yield* tx.exec(
    `DELETE FROM receipts
     WHERE seq IN (
       SELECT r.seq FROM receipts r
       WHERE ${breachClause} AND r.received_at < ?
         AND NOT EXISTS (
           SELECT 1 FROM quotes q
           WHERE q.node_id = r.node_id AND q.fuel_type = r.fuel_type AND q.reported_at = r.reported_at
         )
       ORDER BY r.seq ASC
       LIMIT ?
     )
     RETURNING seq`,
    [cutoffMs, limit],
  );
  return rows.length;
}

/** Groups rows already sorted by forecourt into one record each. */
function toPriceRecords(rows: readonly (typeof QuoteRow.Type)[]): readonly PfsPriceRecord[] {
  const byNode = new Map<string, { nodeId: string; tradingName: string; prices: PfsPrice[] }>();
  for (const row of rows) {
    let record = byNode.get(row.node_id);
    if (!record) {
      record = { nodeId: row.node_id, tradingName: row.trading_name, prices: [] };
      byNode.set(row.node_id, record);
    }
    record.prices.push({
      fuelType: row.fuel_type,
      priceTenthsPpl: tenthsPpl(row.price_tenths),
      reportedAtIso: iso(row.reported_at),
      pumpChangedAtIso: iso(row.pump_changed_at),
    });
  }
  return [...byNode.values()];
}
