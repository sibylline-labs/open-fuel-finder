import {
  defineClient,
  defineDoor,
  defineDurableObject,
  defineKey,
  defineObject,
  defineService,
} from "@sibylline-labs/pragma";
import { IngestWorker } from "@sibylline-labs/pragma/arch";
import { SlaBreachEvent } from "../../pragma.ts";

export const PriceSwingEvent = defineObject({
  id: "srn:obj:fuel/price-swing",
  domain: "fuel",
  states: { observed: "entry" },
});

// @pragma-allow arch-vendor-limit-exceeded: the statutory API and the CMA interim feeds publish the same prices, and exactly one of them is read per deployment
export default defineService("open-fuel-finder-feed-ingest", {
  archetype: IngestWorker,
  owns: {
    objects: [SlaBreachEvent, PriceSwingEvent],
    durableObjects: [defineDurableObject({ binding: "FEED_LEDGER", className: "FeedLedger", jurisdiction: "us" })],
  },
  keys: [
    defineKey({ name: "FUEL_FINDER_CLIENT_ID", category: "vendor" }),
    defineKey({ name: "FUEL_FINDER_CLIENT_SECRET", category: "vendor" }),
  ],
  vendors: ["desnz/service/fuel-finder", "cma/service/interim-road-fuel-feeds"],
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
      accepts: ["srn:obj:fuel/breach-event#recorded", "srn:obj:fuel/price-swing#observed"],
    }),
  },
  clients: {
    events: defineClient({
      to: "srn:res:cloudflare/queue/fuel-events",
      via: "queue:push",
    }),
  },
});
