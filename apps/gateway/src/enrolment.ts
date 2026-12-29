/** Who the gateway knows: API clients and motor fuel traders, each read from one secret. */
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { HeraError } from "@sibylline-labs/hera/core";
import { secret, statusToEffect, type SecretSchema } from "@sibylline-labs/hera/config";
import { ForecourtDetails } from "@open-fuel-finder/aggregator/contract";
import { FUEL_FINDER_V1_3 } from "@open-fuel-finder/fuel-core";
import type { GatewayEnv } from "./env.ts";

/** Reads published prices and forecourts. */
export const READ_SCOPE = FUEL_FINDER_V1_3.scope;
/** Sends forecourts and prices, together with a Mandate. */
export const WRITE_SCOPE = "fuelfinder.write";
/** Reads late price reports, which name traders. */
export const AUDIT_SCOPE = "fuelfinder.audit";
export const ApiScope = Schema.Literals([READ_SCOPE, WRITE_SCOPE, AUDIT_SCOPE]);
export type ApiScope = typeof ApiScope.Type;

const text = (max: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max));
/** One half of a P-256 public key: 32 bytes as unpadded base64url. */
const Coordinate = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/));

const ApiClient = Schema.Struct({
  clientId: text(128),
  /** Lower-case hex SHA-256 of the client secret. The secret itself is never stored. */
  secretSha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  scopes: Schema.Array(ApiScope).check(Schema.isMinLength(1)),
});
export type ApiClient = typeof ApiClient.Type;

const Trader = Schema.Struct({
  /** The API client the trader's access tokens are issued to. */
  clientId: ApiClient.fields.clientId,
  /** The `member_id` the trader signs its mandates as. */
  memberId: text(128),
  /** The passkey that signs them. */
  publicKey: Schema.Struct({ x: Coordinate, y: Coordinate }),
  /** Where the passkey was created: a signature made for any other site is refused. */
  rpId: text(253),
  origin: text(300),
  /** The forecourts the trader is known to control. */
  nodeIds: Schema.Array(ForecourtDetails.fields.nodeId).check(Schema.isMinLength(1)),
});
export type Trader = typeof Trader.Type;

/** Two entries for one client or passkey would leave it to their order which one applies. */
const listOf = <S extends Schema.Top>(entry: S, key: (entry: S["Type"]) => string) =>
  Schema.fromJsonString(
    Schema.Array(entry).check(
      Schema.makeFilter((entries: readonly S["Type"][]) => new Set(entries.map(key)).size === entries.length, {
        expected: "no two entries alike",
      }),
    ),
  );

const ApiClients = listOf(ApiClient, ({ clientId }) => clientId);
const Traders = listOf(Trader, ({ publicKey }) => `${publicKey.x}.${publicKey.y}`);

/** An unset or malformed list is a 503, never an empty one. */
const read = <S extends SecretSchema>(env: GatewayEnv, name: "OAUTH_CLIENTS" | "MFT_TRADERS", schema: S) =>
  statusToEffect(secret({ [name]: env[name] }, name, schema)).pipe(
    Effect.map(Redacted.value),
    Effect.mapError(HeraError.fromConfigError),
  );

export const readClients = (env: GatewayEnv) => read(env, "OAUTH_CLIENTS", ApiClients);
export const readTraders = (env: GatewayEnv) => read(env, "MFT_TRADERS", Traders);
