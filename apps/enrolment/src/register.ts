import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Hera, HeraError } from "@sibylline-labs/hera";
import {
  Admission,
  FindInput,
  ForecourtChangeFor,
  MemberId,
  SERVICE,
  Trader,
  type AdmissionDoor,
  type AdmissionOutcome,
  type AdmissionRefusal,
  type OperatorDoor,
} from "./contract.ts";

/** One object holds every trader, so a removal and a request are always put in one order. */
export const REGISTER_KEY = "uk";
type RegisterKey = typeof REGISTER_KEY;

/**
 * How long a counter or a seen request outlives the mandate or signature it guards. The gateway judges
 * those by its own clock, so this only has to exceed any difference between that clock and this one.
 */
const KEPT_PAST_EXPIRY_SECONDS = 3600;

const TraderRow = Schema.Struct({
  member_id: Schema.String,
  client_id: Schema.String,
  key_x: Schema.String,
  key_y: Schema.String,
  rp_id: Schema.String,
  origin: Schema.String,
});

const toTrader = (row: typeof TraderRow.Type): Trader => ({
  memberId: row.member_id,
  clientId: row.client_id,
  publicKey: { x: row.key_x, y: row.key_y },
  rpId: row.rp_id,
  origin: row.origin,
});
const columnsOf = ({ memberId, clientId, publicKey, rpId, origin }: Trader) => [
  memberId,
  clientId,
  publicKey.x,
  publicKey.y,
  rpId,
  origin,
];

const refused = (reason: AdmissionRefusal): AdmissionOutcome => ({ outcome: "refused", reason });
const notEnrolled = () => HeraError.notFound("No trader is enrolled with that member id");

/**
 * The national register of traders, with what each one's mandates have spent.
 *
 * Counters and seen requests are kept by mandate and member id, apart from the trader's own row, so
 * removing a trader and enrolling it again gives it no use back.
 */
export class TraderRegister
  extends Hera.KeyedDurableObject.configure<object, RegisterKey>({
    service: SERVICE,
    key: (name) => (name === REGISTER_KEY ? Option.some(name) : Option.none()),
    migrations: [
      {
        version: 1,
        name: "001_register",
        sql: [
          `CREATE TABLE traders (
            member_id TEXT PRIMARY KEY,
            client_id TEXT NOT NULL,
            key_x TEXT NOT NULL,
            key_y TEXT NOT NULL,
            rp_id TEXT NOT NULL,
            origin TEXT NOT NULL,
            UNIQUE (key_x, key_y)
          ) WITHOUT ROWID`,
          `CREATE TABLE forecourts (
            member_id TEXT NOT NULL,
            node_id TEXT NOT NULL,
            PRIMARY KEY (member_id, node_id)
          ) WITHOUT ROWID`,
          `CREATE TABLE uses (
            digest TEXT PRIMARY KEY,
            spent INTEGER NOT NULL,
            forget_at INTEGER NOT NULL
          ) WITHOUT ROWID`,
          `CREATE INDEX uses_by_age ON uses (forget_at)`,
          `CREATE TABLE seen (
            member_id TEXT NOT NULL,
            jti TEXT NOT NULL,
            forget_at INTEGER NOT NULL,
            PRIMARY KEY (member_id, jti)
          ) WITHOUT ROWID`,
          `CREATE INDEX seen_by_age ON seen (forget_at)`,
        ],
      },
    ],
    // One request may touch 500 forecourts, and one change may write 1,000.
    sqlCost: { thresholds: { rowsRead: 20_000, rowsWritten: 5_000 } },
  })
  implements AdmissionDoor, OperatorDoor
{
  find(publicKey: Trader["publicKey"]) {
    return Hera.rpcMethod({
      name: "find",
      service: SERVICE,
      input: FindInput,
      handler: ({ x, y }) => {
        // Before the first enrolment there are no tables, and a read must not create them.
        if (!this.isInitialized()) return Effect.succeed(null);
        const rows = this.db.query("SELECT * FROM traders WHERE key_x = ? AND key_y = ?", [x, y], TraderRow);
        return Effect.map(rows, ([row]) => (row === undefined ? null : toTrader(row)));
      },
    })(publicKey);
  }

  /** Every check comes before the first write, so a refused request costs its mandate nothing. */
  admit(request: Admission) {
    const { db } = this;
    return Hera.rpcMethod({
      name: "admit",
      service: SERVICE,
      input: Admission,
      handler: ({ trader, nodeIds, jti, staleAt, mandates }) => {
        const nowSeconds = Math.floor(this.now() / 1000);
        return db.transactSync(function* (tx) {
          const { rows: enrolled } = yield* tx.exec(
            `SELECT 1 FROM traders
             WHERE (member_id, client_id, key_x, key_y, rp_id, origin) = (?, ?, ?, ?, ?, ?)`,
            columnsOf(trader),
          );
          if (enrolled.length === 0) return refused("unknown_trader");
          for (const nodeId of nodeIds) {
            const { rows } = yield* tx.exec("SELECT 1 FROM forecourts WHERE member_id = ? AND node_id = ?", [
              trader.memberId,
              nodeId,
            ]);
            if (rows.length === 0) return refused("forecourt_not_enrolled");
          }
          const { rows: seen } = yield* tx.exec("SELECT 1 FROM seen WHERE member_id = ? AND jti = ?", [
            trader.memberId,
            jti,
          ]);
          if (seen.length > 0) return refused("pop_replayed");
          for (const { digest, maxUses } of mandates) {
            const { rows } = yield* tx.exec("SELECT 1 FROM uses WHERE digest = ? AND spent >= ?", [digest, maxUses]);
            if (rows.length > 0) return refused("exhausted");
          }

          yield* tx.exec("INSERT INTO seen VALUES (?, ?, ?)", [
            trader.memberId,
            jti,
            staleAt + KEPT_PAST_EXPIRY_SECONDS,
          ]);
          for (const { digest, expiresAt } of mandates) {
            yield* tx.exec(
              "INSERT INTO uses VALUES (?, 1, ?) ON CONFLICT (digest) DO UPDATE SET spent = spent + 1",
              [digest, expiresAt + KEPT_PAST_EXPIRY_SECONDS],
            );
          }
          yield* tx.exec("DELETE FROM seen WHERE forget_at < ?", [nowSeconds]);
          yield* tx.exec("DELETE FROM uses WHERE forget_at < ?", [nowSeconds]);
          return { outcome: "admitted" } satisfies AdmissionOutcome;
        });
      },
    })(request);
  }

  enrol(trader: Trader) {
    const { db } = this;
    return Hera.rpcMethod({
      name: "enrol",
      service: SERVICE,
      input: Trader,
      handler: (enrolment) =>
        db.transactSync(function* (tx) {
          const { memberId, publicKey } = enrolment;
          const { rows: others } = yield* tx.exec(
            "SELECT 1 FROM traders WHERE key_x = ? AND key_y = ? AND member_id <> ?",
            [publicKey.x, publicKey.y, memberId],
          );
          if (others.length > 0) return yield* HeraError.conflict("Another trader is enrolled with that passkey");
          const { rows: known } = yield* tx.exec("SELECT 1 FROM traders WHERE member_id = ?", [memberId]);
          const { rows: written } = yield* tx.exec(
            `INSERT INTO traders (member_id, client_id, key_x, key_y, rp_id, origin) VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT (member_id) DO UPDATE SET
               client_id = excluded.client_id, key_x = excluded.key_x, key_y = excluded.key_y,
               rp_id = excluded.rp_id, origin = excluded.origin
             WHERE (client_id, key_x, key_y, rp_id, origin)
               IS NOT (excluded.client_id, excluded.key_x, excluded.key_y, excluded.rp_id, excluded.origin)
             RETURNING member_id`,
            columnsOf(enrolment),
          );
          if (written.length === 0) return { outcome: "unchanged" as const };
          return { outcome: known.length === 0 ? ("enrolled" as const) : ("changed" as const) };
        }),
    })(trader);
  }

  changeForecourts(input: ForecourtChangeFor) {
    const { db } = this;
    return Hera.rpcMethod({
      name: "changeForecourts",
      service: SERVICE,
      input: ForecourtChangeFor,
      handler: ({ memberId, change: { add, remove } }) =>
        db.transactSync(function* (tx) {
          const { rows: known } = yield* tx.exec("SELECT 1 FROM traders WHERE member_id = ?", [memberId]);
          if (known.length === 0) return yield* notEnrolled();
          for (const nodeId of remove) {
            yield* tx.exec("DELETE FROM forecourts WHERE member_id = ? AND node_id = ?", [memberId, nodeId]);
          }
          for (const nodeId of add) {
            yield* tx.exec("INSERT OR IGNORE INTO forecourts VALUES (?, ?)", [memberId, nodeId]);
          }
          const { rows } = yield* tx.exec("SELECT COUNT(*) AS held FROM forecourts WHERE member_id = ?", [memberId]);
          return { forecourts: Number(rows[0]?.["held"]) };
        }),
    })(input);
  }

  remove(memberId: string) {
    const { db } = this;
    return Hera.rpcMethod({
      name: "remove",
      service: SERVICE,
      input: MemberId,
      handler: (id) =>
        db.transactSync(function* (tx) {
          const { rows } = yield* tx.exec("DELETE FROM traders WHERE member_id = ? RETURNING member_id", [id]);
          if (rows.length === 0) return yield* notEnrolled();
          yield* tx.exec("DELETE FROM forecourts WHERE member_id = ?", [id]);
          return { outcome: "removed" as const };
        }),
    })(memberId);
  }
}
