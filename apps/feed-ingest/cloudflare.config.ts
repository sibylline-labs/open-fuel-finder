import { bindings, defineConfig, exports, triggers } from "cf/config";

export default defineConfig({
  worker: {
    name: "open-fuel-finder-feed-ingest",
    compatibilityDate: "2026-07-01",
    entrypoint: "src/index.ts",
    workersDev: false,
    previewUrls: false,
    env: {
      SEARCH_INDEX: bindings.worker({ worker: "open-fuel-finder-search", exportName: "IndexEntrypoint" }),
      FUEL_EVENTS: bindings.queue({ name: "fuel-events" }),
      FEED_LEDGER: bindings.durableObject({ worker: "open-fuel-finder-feed-ingest", exportName: "FeedLedger" }),
    },
    exports: {
      FeedLedger: exports.durableObject({ storage: "sqlite" }),
    },
    triggers: [
      triggers.scheduled({ schedule: "*/15 * * * *" }),
      triggers.queue({ name: "fuel-events", deadLetterQueue: "fuel-events-dlq" }),
    ],
  },
});
