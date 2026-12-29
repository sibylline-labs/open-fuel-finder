import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
  worker: {
    name: "open-fuel-finder-feed-ingest",
    compatibilityDate: "2026-07-01",
    entrypoint: "src/index.ts",
    workersDev: false,
    previewUrls: false,
    env: {
      FUEL_EVENTS: bindings.queue({ name: "fuel-events" }),
    },
    triggers: [
      triggers.scheduled({ schedule: "*/15 * * * *" }),
      triggers.queue({ name: "fuel-events", deadLetterQueue: "fuel-events-dlq" }),
    ],
  },
});
