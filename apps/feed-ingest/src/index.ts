import { WorkerEntrypoint } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { Hera } from "@sibylline-labs/hera";
import { createHeraLogger } from "@sibylline-labs/hera/logger";
import { defineClient, defineDoor, defineTransition } from "@sibylline-labs/hera/v1/descriptors";
import type { FeedIngestEnv } from "./env.ts";
import { FuelEvent } from "./events.ts";
import { activeSources, ledgerFor, pollAll, readCredentials, SERVICE } from "./poll.ts";

export type { FeedIngestEnv } from "./env.ts";
export { FeedLedger } from "./ledger.ts";

/** @pragma:obj srn:obj:fuel/breach-event#raw (entry) */
export type RawBreachEvent = unknown;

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

export const breachesDoor = defineDoor({
  door: "srn:door:open-fuel-finder-feed-ingest/breaches",
  exposure: "queue",
  via: "queue:pull",
  from: "srn:res:cloudflare/queue/fuel-events",
  accepts: ["srn:obj:fuel/breach-event#recorded", "srn:obj:fuel/price-swing#observed"],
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
  in: ["srn:obj:fuel/breach-event#recorded", "srn:obj:fuel/price-swing#observed"],
});

const log = createHeraLogger({
  service: SERVICE,
  events: ["fuel.price_swing_received", "fuel.sla_breach_received"] as const,
});

const consumeFuelEvent = Hera.queueConsumer({
  name: "FeedIngest.consumeFuelEvent",
  service: SERVICE,
  schema: FuelEvent,
  settle: "message",
  handler: ({ body }) =>
    body.kind === "price-swing"
      ? log.info("fuel.price_swing_received", { fuelType: body.fuelType, deltaTenthsPpl: body.deltaTenthsPpl })
      : log.warn("fuel.sla_breach_received", { fuelType: body.fuelType, lagMinutes: body.lagMinutes }),
});

const readStatus = Effect.fn("FeedIngest.readStatus")(function* (env: FeedIngestEnv) {
  const credentials = readCredentials(env);
  const sources = yield* Effect.forEach(activeSources(credentials), (source) =>
    Effect.map(ledgerFor(env, source).cursor(), (cursor) => ({
      source,
      lastRecordedAtIso: cursor === null ? null : new Date(cursor.polledAtMs).toISOString(),
    })),
  );
  return { service: SERVICE, statutoryOauthConfigured: typeof credentials !== "string", sources };
});

/** The gateway's binding to this Worker. */
export class FeedIngestEntrypoint extends WorkerEntrypoint<FeedIngestEnv> {
  status() {
    return Hera.rpcMethod({ name: "status", service: SERVICE, handler: () => readStatus(this.env) })();
  }
}

export default Hera.worker(
  {
    fetch(_req: Request, env: FeedIngestEnv): Response {
      return Response.json({
        ok: true,
        service: SERVICE,
        statutoryOauthConfigured: typeof readCredentials(env) !== "string",
      });
    },
    async scheduled(_controller: ScheduledController, env: FeedIngestEnv): Promise<void> {
      const result = await Hera.rpcMethod({ name: "poll", service: SERVICE, handler: () => pollAll(env) })();
      // Rethrown so the platform records the cron run as failed.
      if (!result.ok) throw new Error(result.code);
    },
    queue(batch: MessageBatch<unknown>, env: FeedIngestEnv): Promise<void> {
      return consumeFuelEvent(batch, env);
    },
  },
  { service: SERVICE },
);
