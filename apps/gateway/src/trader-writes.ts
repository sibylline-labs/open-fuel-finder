/** What a trader may send, over REST or MCP. Nothing reaches the aggregator without a verified mandate. */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { toHttpRpcRequest, type HttpRpcRequest } from "@sibylline-labs/hera";
import { fn as heraFn, HeraError } from "@sibylline-labs/hera/core";
import { rpcClient } from "@sibylline-labs/hera/rpc";
import { ForecourtDetails, Fuel, Registration, type Submission } from "@open-fuel-finder/aggregator/contract";
import { PRICE_BOUNDS_TENTHS } from "@open-fuel-finder/aggregator/rules";
import { parseFuelFinderTimestamp } from "@open-fuel-finder/fuel-core";
import { AGGREGATOR, type GatewayEnv } from "./env.ts";
import { verifyMandate, type VerifiedMandates } from "./mandate.ts";

/** Room for 500 forecourts, the most one request may carry. */
export const MAX_BODY_BYTES = 512 * 1024;

const Instant = Schema.String.check(
  Schema.isMaxLength(40),
  Schema.makeFilter((text: string) => parseFuelFinderTimestamp(text) !== null, {
    expected: "an ISO 8601 time, read as UTC when it names no zone",
  }),
);

export const PriceReports = Schema.Struct({
  reports: Schema.Array(
    Schema.Struct({
      nodeId: ForecourtDetails.fields.nodeId,
      fuelType: Fuel,
      priceTenthsPpl: Schema.Int.check(
        Schema.isBetween({ minimum: PRICE_BOUNDS_TENTHS.min, maximum: PRICE_BOUNDS_TENTHS.max }),
      ).annotate({ description: "Whole tenths of a penny per litre: 142.7p is 1427" }),
      reportedAt: Instant.annotate({ description: "When you report the price" }),
      pumpChangedAt: Instant.annotate({ description: "When the pump changed. The law allows 30 minutes to report it" }),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(500)),
});
export type PriceReports = typeof PriceReports.Type;

export const Forecourts = Schema.Struct({ forecourts: Registration.fields.forecourts });

/** The request with its body read once, so that the bytes checked are the bytes used. */
export const holdRequest = (request: Request) =>
  Effect.tryPromise({
    try: () => toHttpRpcRequest(request, { maxBytes: MAX_BODY_BYTES }),
    catch: (cause) => (HeraError.is(cause) ? cause : HeraError.badRequest()),
  });

/** The only calls to the aggregator's write door. Their first argument comes only from `verifyMandate`. */
const aggregator = (env: GatewayEnv) => rpcClient(() => env.AGGREGATOR, { service: AGGREGATOR });
const sendReports = (env: GatewayEnv, mandates: VerifiedMandates, reports: Submission["reports"]) =>
  aggregator(env).submit({ mandates, reports });
const sendForecourts = (env: GatewayEnv, mandates: VerifiedMandates, forecourts: readonly ForecourtDetails[]) =>
  aggregator(env).register({ mandates, forecourts });

const epochMs = (instant: string) => Date.parse(parseFuelFinderTimestamp(instant) ?? "");

export const submitPrices = heraFn("Gateway.submitPrices")(function* (
  env: GatewayEnv,
  signed: HttpRpcRequest,
  { reports }: PriceReports,
) {
  const mandates = yield* verifyMandate(env, signed, reports);
  const outcomes = yield* sendReports(
    env,
    mandates,
    reports.map(({ reportedAt, pumpChangedAt, ...report }) => ({
      ...report,
      reportedAtMs: epochMs(reportedAt),
      pumpChangedAtMs: epochMs(pumpChangedAt),
    })),
  );
  return { outcomes };
});

export const registerForecourts = heraFn("Gateway.registerForecourts")(function* (
  env: GatewayEnv,
  signed: HttpRpcRequest,
  { forecourts }: typeof Forecourts.Type,
) {
  const mandates = yield* verifyMandate(
    env,
    signed,
    forecourts.map(({ nodeId }) => ({ nodeId, priceTenthsPpl: PRICE_BOUNDS_TENTHS.min })),
  );
  return { outcomes: yield* sendForecourts(env, mandates, forecourts) };
});
