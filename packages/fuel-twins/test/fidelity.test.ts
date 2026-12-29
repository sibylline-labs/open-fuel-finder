import "@sibylline-labs/hera/testing/bun-preload";
import { expect, test } from "bun:test";
import { makeDstRandom } from "@sibylline-labs/hera/testing/dst";
import type { PriceReport } from "@open-fuel-finder/aggregator/rules";
import type { ForecourtDetails } from "../../../apps/aggregator/src/contract.ts";
import { readPage, readReceipts, submitReport, type TwinOutcome } from "../src/registry-twin.ts";
import { EPOCH_MS, FORECOURTS, generateReports, makeNodeStorage } from "../src/workload.ts";

// Loaded after the preload has registered its `cloudflare:workers` stub.
const { HeraTest } = await import("@sibylline-labs/hera/testing/durable-object");
const { ForecourtRegistry } = await import("../../../apps/aggregator/src/registry.ts");

const mandates = FORECOURTS.map((nodeId) => ({ mandateId: "mandate", nodeId, maxPplTenths: 5000 }));
const forecourts = FORECOURTS.map(
  (nodeId): ForecourtDetails => ({
    nodeId,
    tradingName: "Forecourt",
    brand: "Test",
    postcode: "CF10 1EP",
    latitude: 51.48,
    longitude: -3.18,
    isMotorway: false,
    isSupermarket: false,
    closure: "open",
  }),
);

/** Runs a submission that answers without waiting, as every bug-free one does. */
function settle(running: Generator<unknown, TwinOutcome, unknown>): TwinOutcome {
  const step = running.next();
  if (step.done !== true) throw new Error("the twin suspended inside a transaction");
  return step.value;
}

function valueOf<A>(reply: { readonly ok: true; readonly value: A } | { readonly ok: false; readonly code: string }): A {
  if (!reply.ok) throw new Error(reply.code);
  return reply.value;
}

const audited = (nodeId: string, fuelType: string, reportedAtMs: number, lateMinutes: number | null) =>
  `${nodeId}|${fuelType}|${reportedAtMs}|${lateMinutes}`;

// admits: integration: the simulations prove a key-value twin; this holds the shipped SQL to the same answers, pages and breaches
test("the Durable Object answers exactly as its twin does", async () => {
  const outcomes = new Set<string>();
  for (let seed = 1; seed <= 40; seed++) {
    const random = makeDstRandom(seed);
    const harness = HeraTest.makeTestDurableObjectState({ idName: "uk" });
    harness.setClock(EPOCH_MS);
    const registry = new ForecourtRegistry(harness.state, {});
    valueOf(await registry.register({ mandates, forecourts }));
    const twin = makeNodeStorage("main");

    const arrivals = generateReports(random, {
      forecourts: 5,
      grades: ["E10", "B7_STANDARD"],
      changes: 25,
      lateRate: 0.4,
      resendRate: 0.4,
      slipRate: 0.1,
    }).flatMap(({ message: { report, arrivesAtMs } }): { report: PriceReport; arrivesAtMs: number }[] => {
      if (!random.chance(0.1)) return [{ report, arrivesAtMs }];
      const contradiction = { ...report, priceTenthsPpl: report.priceTenthsPpl + 1 };
      const fromTheFuture = { ...report, reportedAtMs: arrivesAtMs + 3_600_000 };
      return [{ report, arrivesAtMs }, { report: contradiction, arrivesAtMs }, { report: fromTheFuture, arrivesAtMs }];
    });

    for (const { report, arrivesAtMs } of arrivals.toSorted((a, b) => a.arrivesAtMs - b.arrivesAtMs)) {
      // The wall clock wanders by up to a minute either way.
      const wallClockMs = arrivesAtMs + random.int(-60_000, 60_000);
      harness.setClock(wallClockMs);
      const expected = settle(submitReport(twin, report, () => wallClockMs));
      expect(valueOf(await registry.submit({ mandates, reports: [report] }))).toEqual([expected]);
      outcomes.add(expected.outcome === "refused" ? expected.code : expected.outcome);
    }

    const midway = EPOCH_MS + 45 * 60_000;
    for (const effectiveStartMs of [null, midway]) {
      const page = valueOf(await registry.prices({ batch: 1, effectiveStartMs }));
      const modelled = readPage(twin, { batch: 1, effectiveStartMs }, 500);
      expect(page.nextStartMs).toBe(modelled.nextStartMs);
      expect(
        page.records.map(({ nodeId, prices }) => ({
          nodeId,
          quotes: prices.map((p) => ({
            nodeId,
            fuelType: p.fuelType,
            priceTenthsPpl: p.priceTenthsPpl as number,
            reportedAtMs: Date.parse(p.reportedAtIso),
            pumpChangedAtMs: Date.parse(p.pumpChangedAtIso ?? ""),
          })),
        })),
      ).toEqual(modelled.records.map(({ nodeId, quotes }) => ({ nodeId, quotes: [...quotes] })));
    }

    const { breaches } = valueOf(await registry.breaches({ afterSeq: 0, limit: 500 }));
    expect(
      breaches.map((b) => audited(b.nodeId, b.fuelType, Date.parse(b.reportedAtIso), b.lateMinutes)).toSorted(),
    ).toEqual(
      readReceipts(twin)
        .filter((r) => r.lateMinutes !== null)
        .map((r) => audited(r.nodeId, r.fuelType, r.reportedAtMs, r.lateMinutes))
        .toSorted(),
    );
  }
  // The comparison only means something if the workload reached every kind of answer.
  expect([...outcomes].toSorted()).toEqual([
    "conflicting-report",
    "duplicate",
    "price-out-of-bounds",
    "published",
    "superseded",
    "timestamp-in-future",
  ]);
});
