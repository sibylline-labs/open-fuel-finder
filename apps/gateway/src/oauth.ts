/** OAuth2 client credentials, as the v1.3 API issues them. */
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { constantTimeEqual, fn as heraFn, HeraError, HeraJws, sha256Hex } from "@sibylline-labs/hera/core";
import type { Minted } from "@sibylline-labs/hera";
import { verifier } from "@sibylline-labs/hera/v1";
import { keyring } from "@sibylline-labs/hera/config";
import { parseCompactJws, verifyCompactEs256Jws } from "@sibylline-labs/mandate";
import { ApiScope, readClients, type ApiClient } from "./enrolment.ts";
import { SERVICE, type GatewayEnv } from "./env.ts";

export const TOKEN_LIFETIME_SECONDS = 3600;
const TOKEN_TYPE = "at+jwt";
const MAX_TOKEN_LENGTH = 2048;

export const TokenRequest = Schema.Struct({
  grant_type: Schema.optionalKey(Schema.Literal("client_credentials")),
  client_id: Schema.String.check(Schema.isMaxLength(128)),
  client_secret: Schema.String.check(Schema.isMaxLength(512)),
  /** Space-separated. Every scope the client holds when left out. */
  scope: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
});

const Claims = Schema.Struct({
  iss: Schema.Literal(SERVICE),
  aud: Schema.Literal(SERVICE),
  sub: Schema.String,
  scope: Schema.String,
  iat: Schema.Int,
  exp: Schema.Int,
});
const decodeClaims = Schema.decodeUnknownResult(Claims);
const isApiScope = Schema.is(ApiScope);

const nowSeconds = Effect.map(Clock.currentTimeMillis, (ms) => Math.floor(ms / 1000));
const signerOf = (env: GatewayEnv) =>
  HeraJws.signer(keyring({ SESSION_SIGNING_KEY: env.SESSION_SIGNING_KEY }, "SESSION_SIGNING_KEY")).pipe(
    Effect.mapError(HeraError.fromConfigError),
  );

/** Compared against when the client is unknown, so both refusals do the same work. */
const NO_CLIENT_HASH = "0".repeat(64);

function requestedScopes(client: ApiClient, scope: string | undefined): readonly ApiScope[] | null {
  if (scope === undefined || scope.trim() === "") return client.scopes;
  const asked = scope.trim().split(/\s+/);
  return asked.every((name) => isApiScope(name) && client.scopes.includes(name)) ? (asked as ApiScope[]) : null;
}

export const issueToken = heraFn("Gateway.issueToken")(function* (
  env: GatewayEnv,
  request: typeof TokenRequest.Type,
) {
  const clients = yield* readClients(env);
  const client = clients.find(({ clientId }) => clientId === request.client_id);
  const presented = yield* Effect.promise(() => sha256Hex(request.client_secret));
  const isMatch = constantTimeEqual(presented, client?.secretSha256 ?? NO_CLIENT_HASH);
  if (!client || !isMatch) return yield* HeraError.unauthorized("Unknown client or wrong secret");
  const scopes = requestedScopes(client, request.scope);
  if (scopes === null) return yield* HeraError.badRequest("This client may not ask for that scope");

  const signer = yield* signerOf(env);
  const iat = yield* nowSeconds;
  const claims: typeof Claims.Type = {
    iss: SERVICE,
    aud: SERVICE,
    sub: client.clientId,
    scope: scopes.join(" "),
    iat,
    exp: iat + TOKEN_LIFETIME_SECONDS,
  };
  const accessToken = yield* signer
    .sign({ payload: JSON.stringify(claims), typ: TOKEN_TYPE })
    .pipe(Effect.mapError(HeraError.fromConfigError));
  const token = { access_token: accessToken, token_type: "Bearer", expires_in: TOKEN_LIFETIME_SECONDS };
  // The published guide shows these fields at the top level, and clients of the live API read them from `data`.
  return { success: true, ...token, data: token };
});

const invalidToken = () => HeraError.unauthorized("Missing, expired or invalid access token", { code: "invalid_token" });

/** @pragma:obj srn:obj:fuel/api-access#presented (entry) */
export type PresentedAccess = string | null;

/** @pragma:obj srn:obj:fuel/api-access#verified (minted: open-fuel-finder-gateway) */
export interface ApiAccess {
  readonly clientId: string;
  readonly scope: ApiScope;
}
export type VerifiedAccess = Minted<ApiAccess, "verified">;

/**
 * Reads an `Authorization` header. It passes when the bearer carries `scope` and its client still
 * holds it, so taking a client or a scope out of `OAUTH_CLIENTS` ends its tokens at once.
 */
export const verifyAccess = verifier(
  {
    name: "verify-access",
    from: ["srn:obj:fuel/api-access#presented"],
    to: "srn:obj:fuel/api-access#verified",
    anchor: { srn: "srn:secret:open-fuel-finder-gateway/SESSION_SIGNING_KEY" },
  },
  (env: GatewayEnv, presented: PresentedAccess, scope: ApiScope) =>
    Effect.gen(function* () {
      const token = /^Bearer ([A-Za-z0-9._-]+)$/i.exec(presented ?? "")?.[1];
      const kid = token === undefined ? undefined : parseCompactJws(token, MAX_TOKEN_LENGTH)?.header.kid;
      if (token === undefined || kid === undefined) return yield* invalidToken();
      const { jwks } = yield* signerOf(env);
      const key = jwks.keys.find((candidate) => candidate.kid === kid);
      if (key === undefined) return yield* invalidToken();
      const signed = yield* Effect.promise(() =>
        verifyCompactEs256Jws(token, key, { expectedTyp: TOKEN_TYPE, maxLength: MAX_TOKEN_LENGTH }),
      );
      if (!signed.ok) return yield* invalidToken();
      const claims = decodeClaims(signed.payload);
      if (Result.isFailure(claims) || claims.success.exp <= (yield* nowSeconds)) return yield* invalidToken();
      const { sub: clientId, scope: granted } = claims.success;
      const client = (yield* readClients(env)).find((candidate) => candidate.clientId === clientId);
      if (client === undefined) return yield* invalidToken();
      if (!granted.split(" ").includes(scope) || !client.scopes.includes(scope)) {
        return yield* HeraError.forbidden(`This needs the ${scope} scope`, { code: "scope_denied" });
      }
      return { clientId, scope };
    }),
);
