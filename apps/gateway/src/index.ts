import * as Effect from "effect/Effect";
import { Hera, HeraError, resolveRequestId } from "@sibylline-labs/hera";
import { defineClient, defineDoor } from "@sibylline-labs/hera/v1/descriptors";
import { SERVICE, type GatewayEnv } from "./env.ts";
import { serveMcp } from "./mcp.ts";
import { makeRoutes } from "./routes.ts";

export type { GatewayEnv } from "./env.ts";

/** @pragma:obj srn:obj:fuel/query#raw (entry) */
export type RawFuelQuery = unknown;

export const apiDoor = defineDoor({
  door: "srn:door:open-fuel-finder-gateway/api",
  envelope: "srn:wire:open-fuel-finder-gateway/answer@1",
  accepts: ["srn:obj:fuel/query#raw", "srn:obj:fuel/mandate#presented", "srn:obj:fuel/api-access#presented", "srn:obj:fuel/breach-event#raw", "srn:obj:fuel/enrolment#submitted"],
  open: { because: "public motorist search and token route; v1.3 pages and enrolment need a bearer token, and trader writes a token and a Mandate" },
});

export const mcpDoor = defineDoor({
  door: "srn:door:open-fuel-finder-gateway/mcp",
  accepts: ["srn:obj:fuel/query#raw", "srn:obj:fuel/mandate#presented", "srn:obj:fuel/api-access#presented"],
  open: { because: "public fuel search tools; late reports need a bearer token, and price submission a token and a Mandate" },
});

export const feedIngestClient = defineClient({
  to: "srn:door:open-fuel-finder-feed-ingest/status",
  in: ["srn:obj:fuel/breach-event#raw"],
});

export const searchClient = defineClient({
  to: "srn:door:open-fuel-finder-search/nearby",
  in: ["srn:obj:fuel/query#raw"],
});

export const aggregatorClient = defineClient({
  to: "srn:door:open-fuel-finder-aggregator/submit",
  in: ["srn:obj:fuel/mandate#verified"],
});

export const snapshotClient = defineClient({
  to: "srn:door:open-fuel-finder-aggregator/snapshot",
  in: ["srn:obj:fuel/query#raw"],
});

export const auditClient = defineClient({
  to: "srn:door:open-fuel-finder-aggregator/audit",
  in: ["srn:obj:fuel/api-access#verified"],
});

export const admissionClient = defineClient({
  to: "srn:door:open-fuel-finder-enrolment/admit",
  in: ["srn:obj:fuel/api-access#verified"],
});

export const enrolmentClient = defineClient({
  to: "srn:door:open-fuel-finder-enrolment/operate",
  in: ["srn:obj:fuel/enrolment#submitted", "srn:obj:fuel/api-access#verified"],
});

const SEARCH_PATHS: ReadonlySet<string> = new Set(["/v1/fuel/nearby", "/v1/fuel/along-route", "/v1/fuel/spreads"]);

const forwardSearch = (request: Request, search: GatewayEnv["SEARCH"]) =>
  Effect.runPromise(
    Hera.httpRpcClient(search, { service: "open-fuel-finder-search" })
      .fetch(request)
      .pipe(Effect.catch((error) => Effect.succeed(HeraError.toResponse(error)))),
  );

const notFound = () =>
  Response.json(
    {
      service: SERVICE,
      notice: "Open Fuel Finder reference gateway (DESNZ ocds-h6vhtk-06e122). See NOTICE.md.",
    },
    { status: 404 },
  );

export default Hera.worker<GatewayEnv, { fetch(req: Request, env: GatewayEnv): Response | Promise<Response> }>(
  {
    fetch(request, env) {
      const { pathname } = new URL(request.url);
      if (pathname === "/healthz") {
        return Response.json({
          ok: true,
          service: SERVICE,
          signingConfigured: Boolean(env.SESSION_SIGNING_KEY),
          feedIngestBound: Boolean(env.FEED_INGEST),
          searchBound: Boolean(env.SEARCH),
          aggregatorBound: Boolean(env.AGGREGATOR),
          enrolmentBound: Boolean(env.ADMISSION && env.ENROLMENT),
        });
      }
      if (SEARCH_PATHS.has(pathname)) return forwardSearch(request, env.SEARCH);
      if (pathname === "/mcp") return serveMcp(request, env);
      return Hera.router(makeRoutes(env), { notFound })(request, {
        heraCtx: { requestId: resolveRequestId(request, undefined, "external") },
      });
    },
  },
  { service: SERVICE },
);
