/** The MCP server at `/mcp`: Streamable HTTP, no sessions, five tools. */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { McpProtocol, McpServer, Tool, Toolkit } from "effect/ai";
import { HttpRouter, HttpServer } from "effect/http";
import type { HttpRpcRequest } from "@sibylline-labs/hera";
import { fn as heraFn, HeraError } from "@sibylline-labs/hera/core";
import { httpRpcClient, rpcClient } from "@sibylline-labs/hera/rpc";
import { BreachQuery, Fuel } from "@open-fuel-finder/aggregator/contract";
import { FUEL_FINDER_V1_3, UK_REGIONS } from "@open-fuel-finder/fuel-core";
import { AUDIT_SCOPE, WRITE_SCOPE } from "./enrolment.ts";
import { AGGREGATOR, SERVICE, type GatewayEnv } from "./env.ts";
import { MandateRefusedError } from "./mandate.ts";
import { toCurrentVersion } from "./mcp-legacy.ts";
import { verifyAccess, type VerifiedAccess } from "./oauth.ts";
import { holdRequest, PriceReports, submitPrices } from "./trader-writes.ts";

const SERVER = {
  name: SERVICE,
  version: "0.1.0",
  instructions:
    "UK road fuel prices. The three search tools need no account. Prices are whole tenths of a penny per litre (1427 is 142.7p) and savings are whole pence. Quote netSavingPence, which counts the fuel burned getting there, not the pump price alone.",
};

/** The HTTP request a tool call came in, as sent, and the Worker's bindings. */
class Call extends Context.Service<Call, { readonly env: GatewayEnv; readonly request: HttpRpcRequest }>()(
  "open-fuel-finder-gateway/mcp/Call",
) {}

const ToolRefusal = Schema.Struct({
  code: Schema.String,
  status: Schema.Int,
  detail: Schema.String,
  /** Which rule refused a mandate. */
  reason: Schema.optionalKey(Schema.String),
  /** Which arguments were wrong. */
  issues: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  help: Schema.optionalKey(Schema.String),
});
type ToolRefusal = typeof ToolRefusal.Type;
const Answer = Schema.Record(Schema.String, Schema.Unknown);
const decodeAnswer = Schema.decodeUnknownResult(Answer);

const MANDATE_HELP =
  `Only an enrolled motor fuel trader can submit prices. Send Authorization: Bearer with a token for the ${WRITE_SCOPE} scope, issued at POST ${FUEL_FINDER_V1_3.tokenPath}. Also sign this HTTP request with signHttpRequest from @sibylline-labs/mandate and send its X-Mandate-Proof and X-Mandate-Pop headers.`;
const AUDIT_HELP = `Late reports name traders. Send Authorization: Bearer with a token for the ${AUDIT_SCOPE} scope, issued at POST ${FUEL_FINDER_V1_3.tokenPath}.`;

const toRefusal =
  (help?: string) =>
  (error: HeraError | MandateRefusedError): ToolRefusal => ({
    code: error.code,
    status: error.httpStatus,
    detail: error.publicMessage,
    ...(error instanceof MandateRefusedError ? { reason: error.reason } : {}),
    ...(help !== undefined && (error.httpStatus === 401 || error.httpStatus === 403) ? { help } : {}),
  });

const between = (minimum: number, maximum: number) => Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const Place = Schema.String.check(Schema.isMaxLength(40)).annotate({
  description: "A UK postcode, a postcode district such as CF10, or latitude,longitude",
});
const fill = {
  fuel: Fuel.annotate({ description: "E10 is standard petrol, E5 super unleaded, B7_STANDARD standard diesel" }),
  litres: Schema.optionalKey(between(1, 200)).annotate({ description: "Size of the fill-up, 40 by default" }),
  mpg: Schema.optionalKey(between(1, 200)).annotate({ description: "Miles per imperial gallon, 40 by default" }),
  limit: Schema.optionalKey(between(1, 50)).annotate({ description: "Most stations to list, 10 by default" }),
};
const publicTool = { success: Answer, failure: ToolRefusal, dependencies: [Call] };

const FindCheapest = Tool.make("fuel_find_cheapest", {
  ...publicTool,
  description: "Finds the stations near a place where a fill-up costs least once the drive there and back is counted.",
  parameters: Schema.Struct({ ...fill, near: Place, radiusMiles: Schema.optionalKey(between(1, 25)) }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const DetourSavings = Tool.make("fuel_detour_savings", {
  ...publicTool,
  description:
    "For a journey, ranks stations near a straight line between the two places by what is saved after the detour. falseEconomy marks a cheaper pump that costs more overall.",
  parameters: Schema.Struct({
    ...fill,
    from: Place,
    to: Place,
    corridorMiles: Schema.optionalKey(between(1, 10)),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const MotorwaySpread = Tool.make("fuel_motorway_spread", {
  ...publicTool,
  description: "Compares the median motorway price with the median supermarket price, by region or for the whole UK.",
  parameters: Schema.Struct({
    fuel: fill.fuel,
    litres: fill.litres,
    region: Schema.optionalKey(Schema.Literals(UK_REGIONS)),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const CmaReport = Tool.make("fuel_cma_compliance_report", {
  ...publicTool,
  description: `Lists price changes reported more than 30 minutes late, for the Competition and Markets Authority. Needs a bearer token with the ${AUDIT_SCOPE} scope. To continue, pass nextAfterSeq as afterSeq.`,
  parameters: Schema.Struct({
    afterSeq: Schema.optionalKey(BreachQuery.fields.afterSeq),
    limit: Schema.optionalKey(BreachQuery.fields.limit),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const SubmitPrice = Tool.make("fuel_submit_mft_price", {
  ...publicTool,
  description:
    "For motor fuel traders: publishes new pump prices. The HTTP request needs the trader's access token and must be signed with its Mandate. Each report gets its own outcome, in the order sent. Sending a report again is safe if the HTTP request is signed again: a signed request is accepted once, and spends one use of the Mandate.",
  parameters: PriceReports,
})
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

/** The only call to the audit door. The aggregator does not check who asks, so `access` must be proof. */
const readBreaches = (env: GatewayEnv, _access: VerifiedAccess, query: BreachQuery) =>
  rpcClient(() => env.AUDIT, { service: AGGREGATOR }).breaches(query);

/** Asks the search Worker, which owns the rules on every argument. */
const search = heraFn("Gateway.mcpSearch")(function* (
  path: string,
  query: Readonly<Record<string, string | number | undefined>>,
) {
  const { env, request } = yield* Call;
  const url = new URL(path, request.url);
  for (const [name, value] of Object.entries(query)) if (value !== undefined) url.searchParams.set(name, String(value));
  const reply = yield* httpRpcClient(env.SEARCH, { service: "open-fuel-finder-search" })
    .fetch(new Request(url))
    .pipe(Effect.mapError(toRefusal()));
  const body = decodeAnswer(yield* Effect.promise(() => reply.json().catch(() => null)));
  if (Result.isFailure(body)) {
    return yield* Effect.fail<ToolRefusal>({ code: "bad_gateway", status: 502, detail: "Search gave no answer" });
  }
  if (reply.ok) return body.success;
  const { code, detail, issues } = body.success;
  return yield* Effect.fail<ToolRefusal>({
    code: String(code),
    status: reply.status,
    detail: String(detail),
    ...(Array.isArray(issues) ? { issues } : {}),
  });
});

const tools = Toolkit.make(FindCheapest, DetourSavings, MotorwaySpread, CmaReport, SubmitPrice);
const handlers = tools.toLayer({
  fuel_find_cheapest: (query) => search("/v1/fuel/nearby", query),
  fuel_detour_savings: (query) => search("/v1/fuel/along-route", query),
  fuel_motorway_spread: (query) => search("/v1/fuel/spreads", query),
  fuel_cma_compliance_report: ({ afterSeq = 0, limit = 100 }) =>
    heraFn("Gateway.mcpAudit")(function* () {
      const { env, request } = yield* Call;
      const bearer = request.headers.find(([name]) => name.toLowerCase() === "authorization")?.[1] ?? null;
      const access = yield* verifyAccess(env, bearer, AUDIT_SCOPE);
      return { ...(yield* readBreaches(env, access, { afterSeq, limit })) };
    })().pipe(Effect.mapError(toRefusal(AUDIT_HELP))),
  fuel_submit_mft_price: (input) =>
    Effect.flatMap(Call, ({ env, request }) => submitPrices(env, request, input)).pipe(
      Effect.mapError(toRefusal(MANDATE_HELP)),
    ),
});

/** Built once for the isolate and holding nothing of any request, which arrives with its own `Call`. */
const server = HttpRouter.toWebHandler(
  McpServer.layerHttpRequestScoped({
    ...SERVER,
    path: "/mcp",
    protocols: [McpProtocol.v2026_07_28],
    registrations: McpServer.toolkit(tools).pipe(Layer.provide(handlers)),
  }).pipe(Layer.provide(HttpServer.layerServices)),
  { disableLogger: true },
);

export const serveMcp = (request: Request, env: GatewayEnv): Promise<Response> =>
  holdRequest(request).pipe(
    Effect.flatMap((held) => {
      const next = toCurrentVersion(held, SERVER);
      return next instanceof Response
        ? Effect.succeed(next)
        : Effect.promise(() => server.handler(next, Context.make(Call, { env, request: held })));
    }),
    Effect.catch((error) => Effect.succeed(HeraError.toResponse(error))),
    Effect.runPromise,
  );
