import { Hera } from "@sibylline-labs/hera";
import { defineClient, defineDoor, defineTransition } from "@sibylline-labs/hera/v1/descriptors";

export interface FeedIngestEnv {
  /** @pragma:key srn:secret:open-fuel-finder-feed-ingest/FUEL_FINDER_CLIENT_SECRET */
  readonly FUEL_FINDER_CLIENT_SECRET: string;
}

/** @pragma:obj srn:obj:fuel/breach-event#raw (entry) */
export type RawBreachEvent = unknown;

/** @pragma:obj srn:obj:fuel/breach-event#recorded (minted: open-fuel-finder-feed-ingest) */
export interface RecordedBreachEvent {
  readonly nodeId: string;
  readonly lagMinutes: number;
}

export const statusDoor = defineDoor({
  door: "srn:door:open-fuel-finder-feed-ingest/status",
  accepts: ["srn:obj:fuel/breach-event#raw"],
  open: { because: "read-only public UK fuel feed status & CMA SLA health reachable only via gateway binding" },
});

export const pollDoor = defineDoor({
  door: "srn:door:open-fuel-finder-feed-ingest/poll",
  exposure: "cron",
  accepts: ["srn:obj:fuel/breach-event#raw"],
});

export const fuelFinderVendorClient = defineClient({
  to: "srn:res:desnz/service/fuel-finder",
  via: "https",
});

export const recordBreach = defineTransition({
  name: "record-sla-breach",
  from: ["srn:obj:fuel/breach-event#raw"],
  to: "srn:obj:fuel/breach-event#recorded",
  anchor: { srn: "srn:secret:open-fuel-finder-feed-ingest/FUEL_FINDER_CLIENT_SECRET" },
});

export const fuelEventsClient = defineClient({
  to: "srn:res:cloudflare/queue/fuel-events",
  via: "queue:push",
  in: ["srn:obj:fuel/breach-event#recorded"],
});

export default Hera.worker<FeedIngestEnv, { fetch(req: Request, env: FeedIngestEnv): Response }>(
  {
    fetch(_req, env) {
      return Response.json({
        ok: true,
        service: "open-fuel-finder-feed-ingest",
        statutoryOauthConfigured: Boolean(env.FUEL_FINDER_CLIENT_SECRET),
      });
    },
  },
  { service: "open-fuel-finder-feed-ingest" },
);
