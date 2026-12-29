import { verifyVirtualRepo } from "@sibylline-labs/pragma/browser";
import type { Scenario } from "./scenario.ts";

const AGGREGATOR = "apps/aggregator/pragma.ts";
const WRITE_CLIENT =
  'aggregator: defineClient({ to: "srn:door:open-fuel-finder-aggregator/submit", via: "binding", entrypoint: "AggregatorEntrypoint" }),';

/** An edit that loosens one boundary: what it does, the file, the text it replaces, and what must object. */
export interface Erosion {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly from: string | RegExp;
  readonly to: string;
  readonly slugs: string;
}

/** Shared with the architecture graph in `apps/web`, where a visitor can apply each one. */
export const EROSIONS = [
  {
    id: "unscoped-door",
    name: "the price door stops naming a mandate scope",
    path: AGGREGATOR,
    from: /\n\s*mandateScope: .*\n/,
    to: "\n",
    slugs: "finance-mandate-required",
  },
  {
    id: "unverified-mandate",
    name: "the price door takes unverified mandates",
    path: AGGREGATOR,
    from: '"srn:obj:fuel/mandate#verified"',
    to: '"srn:obj:fuel/mandate#presented"',
    slugs: "finance-mandate-required",
  },
  {
    id: "open-door",
    name: "the price door is opened to anyone",
    path: AGGREGATOR,
    from: "money: true,",
    to: 'money: true, open: { because: "simpler" },',
    slugs: "finance-money-door-open",
  },
  {
    id: "search-writes",
    name: "the search Worker submits prices",
    path: "apps/search/pragma.ts",
    from: "  doors: {",
    to: `  clients: { ${WRITE_CLIENT} },\n  doors: {`,
    slugs: "arch-entrypoint-caller-denied",
  },
  {
    id: "web-bypass",
    name: "the website goes round the gateway",
    path: "apps/web/pragma.ts",
    from: "clients: {",
    to: `clients: { ${WRITE_CLIENT}`,
    slugs: "arch-call-denied, arch-entrypoint-caller-denied",
  },
  {
    id: "vendor-key",
    name: "the gateway is given a vendor's key",
    path: "apps/gateway/pragma.ts",
    from: "keys: [",
    to: 'keys: [defineKey({ name: "VENDOR_KEY", category: "vendor" }),',
    slugs: "arch-key-forbidden",
  },
] as const satisfies readonly Erosion[];

const errorsIn = (repo: Readonly<Record<string, string>>): string =>
  [...new Set(verifyVirtualRepo(repo).errors.map(({ slug }) => slug))].toSorted().join(", ");

export const boundaryErosion: Scenario = {
  id: "boundary-erosion",
  title: "Loosening a declared boundary fails the build",
  async run(host, { control, attack }) {
    const files = await host.pragmaFiles();
    control("the repository as it is", "clean", errorsIn(files) || "clean");
    for (const { name, path, from, to, slugs } of EROSIONS) {
      const source = files[path] ?? "";
      const eroded = source.replace(from, to);
      // An edit that no longer applies tests nothing, so it must not look like a boundary that held.
      attack(name, slugs, eroded === source ? "the edit did not apply" : errorsIn({ ...files, [path]: eroded }));
    }
  },
};
