import { defineConfig, exports } from "cf/config";

export default defineConfig({
  worker: {
    name: "open-fuel-finder-enrolment",
    compatibilityDate: "2026-07-01",
    entrypoint: "src/index.ts",
    workersDev: false,
    previewUrls: false,
    exports: {
      TraderRegister: exports.durableObject({ storage: "sqlite" }),
    },
  },
});
