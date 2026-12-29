import { expect, test } from "bun:test";
import { EROSIONS } from "@open-fuel-finder/threat-sim/boundary-erosion";
import { viewEstate } from "../src/lab/estate.ts";
import { replay, SCENARIOS, wireFor, type ScenarioId } from "../src/lab/registry.ts";
import { runLab, SUITES } from "../src/lab/seed-lab.ts";
import { readWire } from "../src/lab/wire.ts";
import { estateFiles } from "./estate-files.ts";

const ending = (id: ScenarioId) => {
  const { log, publishedTenthsPpl, breaches } = replay(SCENARIOS[id]);
  const last = log.at(-1)!.outcome;
  return [last.outcome === "refused" ? last.code : last.outcome, publishedTenthsPpl, breaches];
};

// admits: integration: each situation's lesson depends on what the registry held from the report before it
test("each situation ends as its label says", () => {
  expect(ending("on-time")).toEqual(["published", 1427, 0]);
  expect(ending("one-minute-over")).toEqual(["published", 1427, 1]);
  expect(ending("stale-retry")).toEqual(["superseded", 1439, 1]);
  expect(ending("sent-twice")).toEqual(["duplicate", 1427, 0]);
  expect(ending("slipped-digit")).toEqual(["price-out-of-bounds", null, 0]);
  expect(ending("future-dated")).toEqual(["timestamp-in-future", null, 0]);
});

// admits: integration: the wire text shown for a report must be what the real decoder reads back
test("shows each report as the v1.3 decoder reads it", () => {
  expect(readWire(wireFor(SCENARIOS["on-time"][0]))).toMatchObject({
    prices: [{ fuelType: "E10", priceTenthsPpl: 1427 }],
    rejected: [],
  });
  expect(readWire(wireFor(SCENARIOS["slipped-digit"][0]))).toMatchObject({ prices: [], rejected: [["price", 1]] });
});

// admits: algorithmic: chunks must cover every seed once, whatever the count, and stop at the first failure
test("runs every seed asked for, in chunks, and stops at the seed a bug breaks", () => {
  const suite = SUITES[0]!.id;
  const passing = [...runLab({ suite, bug: null, firstSeed: 1, seeds: 60 })];
  expect(passing.map(({ seedsRun, isDone }) => [seedsRun, isDone])).toEqual([
    [25, false],
    [50, false],
    [60, true],
  ]);
  const whole = SUITES[0]!.run({ seeds: { start: 1, count: 1000 } }, "check-then-write").shrunkCounterexample;
  const chunked = [...runLab({ suite, bug: "check-then-write", firstSeed: 1, seeds: 1000 })].at(-1);
  expect(chunked?.isDone).toBe(true);
  expect(chunked?.failure?.seed).toBe(whole!.seed);
  expect(chunked?.seedsRun).toBe(whole!.seed);
});

// admits: integration: an edit that no longer matches the committed files would show a boundary that was never tested
test("draws the repository's own Workers and objects to every edit", async () => {
  const files = await estateFiles();
  const clean = viewEstate(files, null);
  expect(clean.errors).toEqual([]);
  expect(clean.edges.filter(({ from }) => from === "open-fuel-finder-web").map(({ to }) => to)).toEqual([
    "open-fuel-finder-gateway",
  ]);
  for (const { id, slugs } of EROSIONS) {
    const found = [...new Set(viewEstate(files, id).errors.map(({ slug }) => slug as string))].toSorted().join(", ");
    expect(`${id}: ${found}`).toBe(`${id}: ${slugs}`);
  }
  expect(viewEstate(files, "web-bypass").edges.filter(({ isForbidden }) => isForbidden)).toHaveLength(1);
});

// admits: boundary-io: a host import can reach the browser through any package below these
test("loads in a browser with no host module", async () => {
  const { success, outputs } = await Bun.build({
    entrypoints: ["estate", "registry", "seed-lab", "wire"].map((name) =>
      Bun.fileURLToPath(new URL(`../src/lab/${name}.ts`, import.meta.url)),
    ),
    target: "browser",
    external: ["node:*", "bun", "bun:*", "cloudflare:*"],
  });
  expect(success).toBe(true);
  const transpiler = new Bun.Transpiler({ loader: "js" });
  const imports = await Promise.all(outputs.map(async (output) => transpiler.scanImports(await output.text())));
  expect(imports.flat().map(({ path }) => path)).toEqual([]);
});
