import { defineClient, defineDoor, defineKey, defineService } from "@sibylline-labs/pragma";
import { IngestWorker } from "@sibylline-labs/pragma/arch";
import { SlaBreachEvent } from "../../pragma.ts";

export default defineService("open-fuel-finder-feed-ingest", {
  archetype: IngestWorker,
  owns: { objects: [SlaBreachEvent] },
  keys: [defineKey({ name: "FUEL_FINDER_CLIENT_SECRET", category: "vendor" })],
  vendors: ["desnz/service/fuel-finder"],
  doors: {
    poll: defineDoor({
      door: "srn:door:open-fuel-finder-feed-ingest/poll",
      exposure: "cron",
      accepts: ["srn:obj:fuel/breach-event#raw"],
    }),
    status: defineDoor({
      door: "srn:door:open-fuel-finder-feed-ingest/status",
      entrypoint: "FeedIngestEntrypoint",
      accepts: ["srn:obj:fuel/breach-event#raw"],
      allowedCallers: ["open-fuel-finder-gateway"],
    }),
    breaches: defineDoor({
      door: "srn:door:open-fuel-finder-feed-ingest/breaches",
      exposure: "queue",
      accepts: ["srn:obj:fuel/breach-event#recorded"],
    }),
  },
  clients: {
    events: defineClient({
      to: "srn:res:cloudflare/queue/fuel-events",
      via: "queue:push",
    }),
  },
});
