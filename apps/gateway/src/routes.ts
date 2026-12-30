/** The gateway's own HTTP routes: v1.3 for information recipients, writes for traders, and enrolment for the operator. */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HeraHttp } from "@sibylline-labs/hera/http";
import { fn as heraFn, HeraError } from "@sibylline-labs/hera/core";
import { decodeUnknownEffect } from "@sibylline-labs/hera/schema";
import { publicRoute } from "@sibylline-labs/hera/routes";
import { httpRpcClient } from "@sibylline-labs/hera/rpc";
import { ForecourtChange, MemberId, TraderDetails } from "@open-fuel-finder/enrolment/contract";
import { FUEL_FINDER_V1_3 } from "@open-fuel-finder/fuel-core";
import { changeForecourts, ENROL_SCOPE, enrolTrader, READ_SCOPE, removeTrader } from "./enrolment.ts";
import { AGGREGATOR, SERVICE, type GatewayEnv } from "./env.ts";
import { issueToken, TokenRequest, verifyAccess } from "./oauth.ts";
import { Forecourts, holdRequest, PriceReports, registerForecourts, submitPrices } from "./trader-writes.ts";

const readPage = heraFn("Gateway.readPage")(function* (env: GatewayEnv, request: Request) {
  yield* verifyAccess(env, request.headers.get("authorization"), READ_SCOPE);
  // The bearer was for this Worker, so it goes no further.
  const headers = new Headers(request.headers);
  headers.delete("authorization");
  return yield* httpRpcClient(env.SNAPSHOT, { service: AGGREGATOR }).fetch(new Request(request.url, { headers }));
});

/** Holds the exact bytes the trader signed, and decodes the same ones. */
const readSigned = heraFn("Gateway.readSigned")(function* <S extends Schema.Top & { readonly DecodingServices: never }>(
  request: Request,
  schema: S,
) {
  const signed = yield* holdRequest(request);
  const body = yield* decodeUnknownEffect(
    Schema.fromJsonString(schema),
    new TextDecoder().decode(signed.body ?? new ArrayBuffer(0)),
  ).pipe(Effect.mapError((error) => HeraError.fromSchemaError(error, "Invalid request body", "invalid_request_body")));
  return { signed, body };
});

/** Room for 500 forecourts to add and 500 to remove. */
const MAX_ENROLMENT_BYTES = 128 * 1024;
const TRADER_PATH = "/v1/operator/traders/:memberId";
const TraderParams = Schema.Struct({ memberId: MemberId });

export function makeRoutes(env: GatewayEnv) {
  const asOperator = (request: Request) => verifyAccess(env, request.headers.get("authorization"), ENROL_SCOPE);
  const page = (name: string, path: string) =>
    publicRoute({ name, method: "GET", path, service: SERVICE, handler: ({ request }) => readPage(env, request) });
  return [
    publicRoute({
      name: "Gateway.token",
      method: "POST",
      path: FUEL_FINDER_V1_3.tokenPath,
      service: SERVICE,
      maxBodyBytes: 4096,
      bodyFormat: "json-or-form",
      body: TokenRequest,
      handler: ({ body }) => Effect.map(issueToken(env, body), (token) => HeraHttp.raw(token)),
    }),
    page("Gateway.stations", FUEL_FINDER_V1_3.stationsPath),
    page("Gateway.prices", FUEL_FINDER_V1_3.pricesPath),
    publicRoute({
      name: "Gateway.submitPrices",
      method: "POST",
      path: "/v1/mft/prices",
      service: SERVICE,
      handler: ({ request }) =>
        Effect.flatMap(readSigned(request, PriceReports), ({ signed, body }) => submitPrices(env, signed, body)),
    }),
    publicRoute({
      name: "Gateway.registerForecourts",
      method: "PUT",
      path: "/v1/mft/forecourts",
      service: SERVICE,
      handler: ({ request }) =>
        Effect.flatMap(readSigned(request, Forecourts), ({ signed, body }) => registerForecourts(env, signed, body)),
    }),
    publicRoute({
      name: "Gateway.enrolTrader",
      method: "PUT",
      path: TRADER_PATH,
      service: SERVICE,
      maxBodyBytes: MAX_ENROLMENT_BYTES,
      params: TraderParams,
      body: TraderDetails,
      handler: ({ request, params, body }) =>
        Effect.flatMap(asOperator(request), (access) => enrolTrader(env, access, { ...params, ...body })),
    }),
    publicRoute({
      name: "Gateway.changeForecourts",
      method: "PATCH",
      path: `${TRADER_PATH}/forecourts`,
      service: SERVICE,
      maxBodyBytes: MAX_ENROLMENT_BYTES,
      params: TraderParams,
      body: ForecourtChange,
      handler: ({ request, params, body }) =>
        Effect.flatMap(asOperator(request), (access) => changeForecourts(env, access, { ...params, change: body })),
    }),
    publicRoute({
      name: "Gateway.removeTrader",
      method: "DELETE",
      path: TRADER_PATH,
      service: SERVICE,
      params: TraderParams,
      handler: ({ request, params }) =>
        Effect.flatMap(asOperator(request), (access) => removeTrader(env, access, params.memberId)),
    }),
  ];
}
