import { Hera } from "@sibylline-labs/hera";
import { defineClient, defineDoor, defineTransition } from "@sibylline-labs/hera/v1/descriptors";

export interface GatewayEnv {
  /** @pragma:key srn:secret:open-fuel-finder-gateway/SESSION_SIGNING_KEY */
  readonly SESSION_SIGNING_KEY: string;
  readonly FEED_INGEST: Fetcher;
  readonly SEARCH: Fetcher;
  readonly AGGREGATOR: Fetcher;
}

/** @pragma:obj srn:obj:fuel/query#raw (entry) */
export type RawFuelQuery = unknown;

/** @pragma:obj srn:obj:fuel/mandate#presented (entry) */
export type PresentedTraderMandate = unknown;

/** @pragma:obj srn:obj:fuel/mandate#verified (minted: open-fuel-finder-gateway) */
export interface VerifiedTraderMandate {
  readonly mandateId: string;
  readonly nodeId: string;
  readonly maxPplTenths: number;
}

export const apiDoor = defineDoor({
  door: "srn:door:open-fuel-finder-gateway/api",
  accepts: ["srn:obj:fuel/query#raw", "srn:obj:fuel/mandate#presented", "srn:obj:fuel/breach-event#raw"],
  open: { because: "public UK Fuel Finder API v1.3, motorist search, feed status, and MFT Mandate submission entrypoint" },
});

export const verifyMandate = defineTransition({
  name: "verify-mandate",
  from: ["srn:obj:fuel/mandate#presented"],
  to: "srn:obj:fuel/mandate#verified",
  anchor: { srn: "srn:secret:open-fuel-finder-gateway/SESSION_SIGNING_KEY" },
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

export default Hera.worker<GatewayEnv, { fetch(req: Request, env: GatewayEnv): Response | Promise<Response> }>(
  {
    fetch(request, env) {
      const url = new URL(request.url);
      if (url.pathname === "/healthz") {
        return Response.json({
          ok: true,
          service: "open-fuel-finder-gateway",
          signingConfigured: Boolean(env.SESSION_SIGNING_KEY),
          feedIngestBound: Boolean(env.FEED_INGEST),
          searchBound: Boolean(env.SEARCH),
          aggregatorBound: Boolean(env.AGGREGATOR),
        });
      }
      return Response.json(
        {
          service: "open-fuel-finder-gateway",
          notice: "Open Fuel Finder reference gateway (DESNZ ocds-h6vhtk-06e122). See NOTICE.md.",
        },
        { status: 404 },
      );
    },
  },
  { service: "open-fuel-finder-gateway" },
);
