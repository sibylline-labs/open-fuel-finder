import * as Effect from "effect/Effect";
import { Hera, HeraOutbox } from "@sibylline-labs/hera";
import type { TenthsPpl } from "@open-fuel-finder/fuel-core";
import type { FeedIngestEnv } from "./env.ts";
import { eventsFor, supersedes, type PriceObservation, type StoredQuote } from "./events.ts";

const SERVICE = "open-fuel-finder-feed-ingest";

export interface PollCursor {
  /** Start of the last successful pull; the next incremental pull resumes from here. */
  readonly polledAtMs: number;
  /** Start of the last successful full baseline. */
  readonly baselineAtMs: number;
}

export interface RecordInput {
  readonly observations: readonly PriceObservation[];
  readonly polledAtMs: number;
  readonly isBaseline: boolean;
  /** Leave the cursor where it was, so the next poll covers this window again. */
  readonly holdCursor?: boolean;
}

export interface RecordSummary {
  readonly applied: number;
  readonly priceSwings: number;
  readonly slaBreaches: number;
}

interface QuoteRow {
  readonly node_id: string;
  readonly fuel_type: string;
  readonly price_tenths: number;
  readonly reported_at: number;
  readonly pump_changed_at: number | null;
}

/**
 * The last price each forecourt reported, one object per source.
 *
 * New prices, the events they raise and the poll cursor commit in one transaction, and the outbox
 * delivers the events to the queue. A crash or a queue outage therefore neither loses an event nor
 * raises it against a price that was never stored.
 */
export class FeedLedger extends Hera.KeyedDurableObject.configure<FeedIngestEnv>({
  service: SERVICE,
  migrations: [
    {
      version: 1,
      name: "001_quotes",
      sql: `
        CREATE TABLE quotes (
          node_id TEXT NOT NULL,
          fuel_type TEXT NOT NULL,
          price_tenths INTEGER NOT NULL,
          reported_at INTEGER NOT NULL,
          pump_changed_at INTEGER,
          PRIMARY KEY (node_id, fuel_type)
        ) WITHOUT ROWID;
        CREATE TABLE poll_cursor (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          polled_at INTEGER NOT NULL,
          baseline_at INTEGER NOT NULL
        );
      `,
    },
  ],
  // Every poll compares against the source's whole ledger, so only a scan past the national total is news.
  sqlCost: { thresholds: { rowsRead: 100_000, rowsWritten: 100_000 } },
  outboxBatchSize: HeraOutbox.QUEUE_LIMITS.maxMessages,
  deliverOutboxBatch: HeraOutbox.queueSink({ binding: (env: FeedIngestEnv) => env.FUEL_EVENTS }),
}) {
  cursor() {
    const { db } = this;
    return Hera.rpcMethod({
      name: "cursor",
      service: SERVICE,
      handler: (): Effect.Effect<PollCursor | null, unknown> =>
        db.isInitialized()
          ? Effect.map(
              db.query<{ polled_at: number; baseline_at: number }>("SELECT polled_at, baseline_at FROM poll_cursor"),
              ([row]) => (row ? { polledAtMs: row.polled_at, baselineAtMs: row.baseline_at } : null),
            )
          : Effect.succeed(null),
    })();
  }

  record(input: RecordInput) {
    const { db } = this;
    return Hera.rpcMethod({
      name: "record",
      service: SERVICE,
      handler: () =>
        db.transactWithOutbox(function* (tx) {
          const stored = new Map<string, StoredQuote>();
          for (const row of yield* tx.query<QuoteRow>("SELECT * FROM quotes")) {
            stored.set(`${row.node_id}|${row.fuel_type}`, {
              priceTenthsPpl: row.price_tenths as TenthsPpl,
              reportedAtMs: row.reported_at,
              pumpChangedAtMs: row.pump_changed_at,
            });
          }
          let applied = 0;
          let priceSwings = 0;
          let slaBreaches = 0;
          for (const next of input.observations) {
            const key = `${next.nodeId}|${next.fuelType}`;
            const previous = stored.get(key);
            if (!supersedes(next, previous)) continue;
            yield* tx.exec(
              `INSERT INTO quotes (node_id, fuel_type, price_tenths, reported_at, pump_changed_at)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT (node_id, fuel_type) DO UPDATE SET
                 price_tenths = excluded.price_tenths,
                 reported_at = excluded.reported_at,
                 pump_changed_at = excluded.pump_changed_at`,
              [next.nodeId, next.fuelType, next.priceTenthsPpl, next.reportedAtMs, next.pumpChangedAtMs],
            );
            stored.set(key, next);
            applied += 1;
            for (const event of eventsFor(next, previous)) {
              yield* tx.enqueueOutbox({ id: event.eventId, type: `fuel.${event.kind}@1`, payload: event });
              if (event.kind === "price-swing") priceSwings += 1;
              else slaBreaches += 1;
            }
          }
          if (input.holdCursor) return { applied, priceSwings, slaBreaches } satisfies RecordSummary;
          yield* tx.exec(
            `INSERT INTO poll_cursor (id, polled_at, baseline_at) VALUES (1, ?, ?)
             ON CONFLICT (id) DO UPDATE SET
               polled_at = excluded.polled_at,
               baseline_at = CASE WHEN ? THEN excluded.baseline_at ELSE baseline_at END`,
            [input.polledAtMs, input.polledAtMs, input.isBaseline ? 1 : 0],
          );
          return { applied, priceSwings, slaBreaches } satisfies RecordSummary;
        }),
    })();
  }
}
