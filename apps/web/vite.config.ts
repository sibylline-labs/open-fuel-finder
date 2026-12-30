import { fileURLToPath } from "node:url";
import { cloudflare, type PluginConfig } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { bindings } from "cf/config";
import { defineConfig } from "vite";
import aggregator from "../aggregator/cloudflare.config.ts";
import enrolment from "../enrolment/cloudflare.config.ts";
import feedIngest from "../feed-ingest/cloudflare.config.ts";
import gateway from "../gateway/cloudflare.config.ts";
import search from "../search/cloudflare.config.ts";

type AuxiliaryWorker = NonNullable<PluginConfig["auxiliaryWorkers"]>[number];
type WorkerConfig = Exclude<AuxiliaryWorker["config"], (...args: never) => unknown>;

/** Runs another Worker of the estate beside this one in `cf dev`. It is never part of this build. */
function besideInDev(app: string, worker: { readonly entrypoint: string; readonly env?: object }): AuxiliaryWorker {
  return {
    devOnly: true,
    config: {
      ...worker,
      entrypoint: fileURLToPath(new URL(`../${app}/${worker.entrypoint}`, import.meta.url)),
      // Local workerd has no Durable Object jurisdictions; a deployed Worker never sees this.
      env: { ...worker.env, HERA_LOCAL_WORKERD: bindings.text("1") },
      // `cf/config` types a Durable Object's container as an object, and this plugin as its name.
    } as unknown as WorkerConfig,
  };
}

export default defineConfig({
  plugins: [
    cloudflare({
      viteEnvironment: { name: "ssr" },
      auxiliaryWorkers: [
        besideInDev("gateway", gateway.worker),
        besideInDev("search", search.worker),
        besideInDev("aggregator", aggregator.worker),
        besideInDev("enrolment", enrolment.worker),
        besideInDev("feed-ingest", feedIngest.worker),
      ],
    }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
});
