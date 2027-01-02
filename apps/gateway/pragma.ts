import { defineClient, defineDoor, defineKey, defineService } from "@sibylline-labs/pragma";
import { EdgeGateway } from "@sibylline-labs/pragma/arch";

// @pragma-allow arch-ingress-forbidden: no custom domain deployed yet; workersDev and previewUrls are false so nothing reaches it until a hostname is declared
export default defineService("open-fuel-finder-gateway", {
  archetype: EdgeGateway,
  keys: [
    defineKey({ name: "SESSION_SIGNING_KEY", category: "signing" }),
    defineKey({ name: "OAUTH_CLIENTS", category: "auth" }),
  ],
  doors: {
    api: defineDoor({
      door: "srn:door:open-fuel-finder-gateway/api",
      exposure: "public",
      accepts: [
        "srn:obj:fuel/query#raw",
        "srn:obj:fuel/mandate#presented",
        "srn:obj:fuel/api-access#presented",
        "srn:obj:fuel/enrolment#submitted",
      ],
    }),
    mcp: defineDoor({
      door: "srn:door:open-fuel-finder-gateway/mcp",
      exposure: "public",
      accepts: ["srn:obj:fuel/query#raw", "srn:obj:fuel/mandate#presented", "srn:obj:fuel/api-access#presented"],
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
    snapshot: defineClient({
      to: "srn:door:open-fuel-finder-aggregator/snapshot",
      via: "binding",
      entrypoint: "SnapshotEntrypoint",
    }),
    audit: defineClient({
      to: "srn:door:open-fuel-finder-aggregator/audit",
      via: "binding",
      entrypoint: "AuditEntrypoint",
    }),
    admission: defineClient({
      to: "srn:door:open-fuel-finder-enrolment/admit",
      via: "binding",
      entrypoint: "AdmissionEntrypoint",
    }),
    enrolment: defineClient({
      to: "srn:door:open-fuel-finder-enrolment/operate",
      via: "binding",
      entrypoint: "OperatorEntrypoint",
    }),
  },
});
