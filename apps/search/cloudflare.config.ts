import { defineConfig, exports } from "cf/config";

export default defineConfig({
  worker: {
    name: "open-fuel-finder-search",
    compatibilityDate: "2026-07-01",
    entrypoint: "src/index.ts",
    workersDev: false,
    previewUrls: false,
    exports: {
      SpatialTileIndex: exports.durableObject({ storage: "sqlite" }),
    },
  },
});
