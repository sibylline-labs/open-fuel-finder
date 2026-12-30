/** Who the gateway knows: API clients, read from a secret, and motor fuel traders, from the enrolment Worker. */
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { HeraError } from "@sibylline-labs/hera/core";
import { secret, statusToEffect } from "@sibylline-labs/hera/config";
import { rpcClient } from "@sibylline-labs/hera/rpc";
import type { Admission, ForecourtChangeFor, Trader } from "@open-fuel-finder/enrolment/contract";
import { FUEL_FINDER_V1_3 } from "@open-fuel-finder/fuel-core";
import { ENROLMENT, type GatewayEnv } from "./env.ts";
import type { VerifiedAccess } from "./oauth.ts";

/** Reads published prices and forecourts. */
export const READ_SCOPE = FUEL_FINDER_V1_3.scope;
/** Sends forecourts and prices, together with a Mandate. */
export const WRITE_SCOPE = "fuelfinder.write";
/** Reads late price reports, which name traders. */
export const AUDIT_SCOPE = "fuelfinder.audit";
/** Decides who may send prices, and for which forecourts. Only the operator's own client should hold it. */
export const ENROL_SCOPE = "fuelfinder.enrol";
export const ApiScope = Schema.Literals([READ_SCOPE, WRITE_SCOPE, AUDIT_SCOPE, ENROL_SCOPE]);
export type ApiScope = typeof ApiScope.Type;

const text = (max: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max));

const ApiClient = Schema.Struct({
  clientId: text(128),
  /** Lower-case hex SHA-256 of the client secret. The secret itself is never stored. */
  secretSha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  scopes: Schema.Array(ApiScope).check(Schema.isMinLength(1)),
});
export type ApiClient = typeof ApiClient.Type;

/** Two entries for one client would leave it to their order which one applies. */
const ApiClients = Schema.fromJsonString(
  Schema.Array(ApiClient).check(
    Schema.makeFilter(
      (clients: readonly ApiClient[]) => new Set(clients.map(({ clientId }) => clientId)).size === clients.length,
      { expected: "no two entries for one client" },
    ),
  ),
);

/** An unset or malformed list is a 503, never an empty one. */
export const readClients = (env: GatewayEnv) =>
  statusToEffect(secret({ OAUTH_CLIENTS: env.OAUTH_CLIENTS }, "OAUTH_CLIENTS", ApiClients)).pipe(
    Effect.map(Redacted.value),
    Effect.mapError(HeraError.fromConfigError),
  );

/**
 * The only calls to the enrolment Worker. It does not check who asks, so each takes the access that
 * was verified for it: a trader's own to be admitted, an operator's to change who is enrolled.
 */
const admission = (env: GatewayEnv) => rpcClient(() => env.ADMISSION, { service: ENROLMENT });
export const findTrader = (env: GatewayEnv, _access: VerifiedAccess, publicKey: Trader["publicKey"]) =>
  admission(env).find(publicKey);
export const admitRequest = (env: GatewayEnv, _access: VerifiedAccess, request: Admission) =>
  admission(env).admit(request);

const operator = (env: GatewayEnv) => rpcClient(() => env.ENROLMENT, { service: ENROLMENT });
export const enrolTrader = (env: GatewayEnv, _access: VerifiedAccess, trader: Trader) => operator(env).enrol(trader);
export const changeForecourts = (env: GatewayEnv, _access: VerifiedAccess, change: ForecourtChangeFor) =>
  operator(env).changeForecourts(change);
export const removeTrader = (env: GatewayEnv, _access: VerifiedAccess, memberId: string) =>
  operator(env).remove(memberId);
