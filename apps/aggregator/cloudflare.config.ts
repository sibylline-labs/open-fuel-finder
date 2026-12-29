import { defineConfig, exports } from "cf/config";

export default defineConfig({
  worker: {
    name: "open-fuel-finder-aggregator",
    compatibilityDate: "2026-07-01",
    entrypoint: "src/index.ts",
    workersDev: false,
    previewUrls: false,
    exports: {
      ForecourtRegistry: exports.durableObject({ storage: "sqlite" }),
    },
  },
});
