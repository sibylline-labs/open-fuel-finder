import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "open-fuel-finder-gateway",
    compatibilityDate: "2026-07-01",
    entrypoint: "src/index.ts",
    workersDev: false,
    previewUrls: false,
    env: {
      FEED_INGEST: bindings.worker({ worker: "open-fuel-finder-feed-ingest", exportName: "FeedIngestEntrypoint" }),
      SEARCH: bindings.worker({ worker: "open-fuel-finder-search", exportName: "SearchEntrypoint" }),
      AGGREGATOR: bindings.worker({ worker: "open-fuel-finder-aggregator", exportName: "AggregatorEntrypoint" }),
      SNAPSHOT: bindings.worker({ worker: "open-fuel-finder-aggregator", exportName: "SnapshotEntrypoint" }),
      AUDIT: bindings.worker({ worker: "open-fuel-finder-aggregator", exportName: "AuditEntrypoint" }),
      ADMISSION: bindings.worker({ worker: "open-fuel-finder-enrolment", exportName: "AdmissionEntrypoint" }),
      ENROLMENT: bindings.worker({ worker: "open-fuel-finder-enrolment", exportName: "OperatorEntrypoint" }),
    },
  },
});
