/**
 * The site's only way to fuel data: three read-only routes, each one call to the gateway. When the
 * gateway fails, the reader is told so. No stored or sample price ever stands in for a live one.
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Hera, HeraError, resolveRequestId } from "@sibylline-labs/hera";
import { HeraHttp } from "@sibylline-labs/hera/http";
import { publicRoute } from "@sibylline-labs/hera/routes";
import { bffClient, type BffFetcher, type BffResult } from "@sibylline-labs/hera/v1";
import { Ranking, Spreads } from "./contract.ts";
import { resolvePlace } from "./places.ts";

export const SERVICE = "open-fuel-finder-web";

/** @pragma:obj srn:obj:fuel/query#raw (entry) */
export type RawFuelQuery = URLSearchParams;

/**
 * A decoded body, or the gateway's reason for refusing.
 * @pragma:wire srn:wire:open-fuel-finder-gateway/answer@1
 */
export type GatewayAnswer<A> = BffResult<A>;

export interface WebEnv {
  readonly GATEWAY?: BffFetcher;
}

const gatewayFor = (env: WebEnv) =>
  bffClient({
    from: "srn:door:open-fuel-finder-web/app",
    to: "srn:door:open-fuel-finder-gateway/api",
    envelope: "srn:wire:open-fuel-finder-gateway/answer@1",
    in: ["srn:obj:fuel/query#raw"],
    getBinding: () => env.GATEWAY,
    calls: (send) => ({
      nearby: (query: RawFuelQuery): Effect.Effect<GatewayAnswer<Ranking>> =>
        send({ method: "GET", path: `/v1/fuel/nearby?${query}` }, Ranking),
      alongRoute: (query: RawFuelQuery): Effect.Effect<GatewayAnswer<Ranking>> =>
        send({ method: "GET", path: `/v1/fuel/along-route?${query}` }, Ranking),
      spreads: (query: RawFuelQuery): Effect.Effect<GatewayAnswer<Spreads>> =>
        send({ method: "GET", path: `/v1/fuel/spreads?${query}` }, Spreads),
    }),
  });

const RETRY_AFTER_SECONDS = 5;

/** The gateway's own refusal of the reader's input passes through; anything else is an outage. */
function answer<A>(result: GatewayAnswer<A>) {
  if (result.ok) return Effect.succeed(HeraHttp.raw(result.value));
  if (result.status === 404) return Effect.fail(HeraError.notFound(result.detail));
  if (result.status === 400) return Effect.fail(HeraError.badRequest(result.detail));
  return Effect.fail(
    HeraError.serviceUnavailable("Fuel prices are unavailable right now", { retryAfter: RETRY_AFTER_SECONDS }),
  );
}

const text = (max: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max));
/** The gateway checks what these mean. Here they are only kept short. */
const Place = text(40);
const Short = text(12);
const fill = { fuel: Short, litres: Schema.optionalKey(Short), mpg: Schema.optionalKey(Short) };

const RESULTS = "8";

function searchParams(query: Readonly<Record<string, string | undefined>>): URLSearchParams {
  const given = Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined);
  return new URLSearchParams(given);
}

function makeRoutes(env: WebEnv) {
  const gateway = gatewayFor(env);
  return [
    publicRoute({
      name: "Web.nearby",
      method: "GET",
      path: "/api/fuel/nearby",
      service: SERVICE,
      strictQuery: true,
      query: Schema.Struct({ ...fill, near: Place, radiusMiles: Schema.optionalKey(Short) }),
      handler: ({ query }) =>
        Effect.flatMap(
          gateway.nearby(searchParams({ ...query, near: resolvePlace(query.near), limit: RESULTS })),
          answer,
        ),
    }),
    publicRoute({
      name: "Web.alongRoute",
      method: "GET",
      path: "/api/fuel/along-route",
      service: SERVICE,
      strictQuery: true,
      query: Schema.Struct({ ...fill, from: Place, to: Place }),
      handler: ({ query }) =>
        Effect.flatMap(
          gateway.alongRoute(
            searchParams({ ...query, from: resolvePlace(query.from), to: resolvePlace(query.to), limit: RESULTS }),
          ),
          answer,
        ),
    }),
    publicRoute({
      name: "Web.spreads",
      method: "GET",
      path: "/api/fuel/spreads",
      service: SERVICE,
      strictQuery: true,
      query: Schema.Struct({ fuel: Short }),
      handler: ({ query }) => Effect.flatMap(gateway.spreads(searchParams(query)), answer),
    }),
  ];
}

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "strict-transport-security": "max-age=31536000",
} as const;

/** Scripts need the page's own nonce. Inline styles are allowed: React writes `style` attributes. */
const contentSecurityPolicy = (nonce: string) =>
  [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    // Vite inlines the smallest font subsets into the stylesheet.
    "font-src 'self' data:",
    "connect-src 'self'",
    "manifest-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");

export interface SiteOptions {
  readonly renderPage: (request: Request, nonce: string) => Response | Promise<Response>;
  /** Off under the dev server, whose hot reload injects scripts of its own. */
  readonly enforceCsp: boolean;
}

export function makeSite({ renderPage, enforceCsp }: SiteOptions) {
  return {
    async fetch(request: Request, env: WebEnv): Promise<Response> {
      const { pathname } = new URL(request.url);
      const isData = pathname.startsWith("/api/");
      const nonce = crypto.randomUUID();
      let response: Response;
      if (pathname === "/healthz") {
        response = Response.json({ ok: true, service: SERVICE, gatewayBound: Boolean(env.GATEWAY) });
      } else if (isData) {
        response = await Hera.router(makeRoutes(env))(request, {
          heraCtx: { requestId: resolveRequestId(request, undefined, "external") },
        });
      } else {
        response = await renderPage(request, nonce);
      }
      const secured = new Response(response.body, response);
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) secured.headers.set(name, value);
      if (enforceCsp && !isData) secured.headers.set("content-security-policy", contentSecurityPolicy(nonce));
      return secured;
    },
  };
}
