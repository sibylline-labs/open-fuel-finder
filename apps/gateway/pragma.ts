import { defineClient, defineDoor, defineKey, defineService } from "@sibylline-labs/pragma";
import { EdgeGateway } from "@sibylline-labs/pragma/arch";

export default defineService("open-fuel-finder-gateway", {
  archetype: EdgeGateway,
  keys: [defineKey({ name: "SESSION_SIGNING_KEY", category: "signing" })],
  doors: {
    api: defineDoor({
      door: "srn:door:open-fuel-finder-gateway/api",
      exposure: "public",
      accepts: ["srn:obj:fuel/query#raw", "srn:obj:fuel/mandate#presented"],
    }),
  },
  clients: {
    feedIngest: defineClient({
      to: "srn:door:open-fuel-finder-feed-ingest/status",
      via: "binding",
      entrypoint: "FeedIngestEntrypoint",
    }),
    search: defineClient({
      to: "srn:door:open-fuel-finder-search/nearby",
      via: "binding",
      entrypoint: "SearchEntrypoint",
    }),
    aggregator: defineClient({
      to: "srn:door:open-fuel-finder-aggregator/submit",
      via: "binding",
      entrypoint: "AggregatorEntrypoint",
    }),
  },
});
