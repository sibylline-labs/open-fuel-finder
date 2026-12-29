import type { DoStorage, DstSuite } from "@sibylline-labs/hera/testing/dst";
import type { PriceReport } from "@open-fuel-finder/aggregator/rules";
import { STATUTORY_REPORTING_SLA_MS } from "@open-fuel-finder/fuel-core";
import { readReceipts, type TwinBug, type TwinOutcome } from "./registry-twin.ts";
import {
  acceptedArrivals,
  deliverReport,
  describeReport,
  generateReports,
  makeNodeStorage,
  type ReportMessage,
} from "./workload.ts";

/** Every report over 30 minutes late is on the CMA's list once, and nobody who was on time is. */
export function makeBreachAuditSuite(bug?: TwinBug): DstSuite<ReportMessage, undefined, TwinOutcome> {
  return {
    name: "cma-sla-breach-zero-loss",
    boot: () => undefined,
    storage: makeNodeStorage,
    generate: (random) =>
      generateReports(random, {
        forecourts: 4,
        grades: ["E10", "B7_STANDARD"],
        changes: 18,
        lateRate: 0.4,
        resendRate: 0.4,
        slipRate: 0.05,
      }),
    handle: (ctx, message) => deliverReport(ctx, message, bug),
    // Crashes are what lose a breach, so they come up more often than the default.
    faults: { rate: 0.4 },
    invariants: {
      "no-false-breach": (world) => {
        const late = lateChanges(world.node("witness").storage);
        const accused = new Set<string>();
        for (const receipt of readReceipts(world.node().storage)) {
          if (receipt.lateMinutes === null) continue;
          const change = changeId(receipt);
          if (!late.has(change)) return `accused an on-time trader: ${describeReport(receipt)}`;
          if (accused.has(change)) return `recorded one breach twice: ${describeReport(receipt)}`;
          accused.add(change);
        }
        return true;
      },
    },
    settled: {
      "every-breach-is-recorded": (world) => {
        const recorded = new Set(
          readReceipts(world.node().storage).flatMap((r) => (r.lateMinutes === null ? [] : [changeId(r)])),
        );
        for (const [change, report] of lateChanges(world.node("witness").storage)) {
          if (!recorded.has(change)) return `lost a breach: ${describeReport(report)}`;
        }
        return true;
      },
    },
  };
}

/** Pump changes whose first report arrived over the limit, worked out from arrivals alone. */
function lateChanges(witness: DoStorage): ReadonlyMap<string, PriceReport> {
  const settled = new Set<string>();
  const late = new Map<string, PriceReport>();
  for (const { report, receivedAtMs } of acceptedArrivals(witness)) {
    const change = changeId(report);
    if (settled.has(change)) continue;
    settled.add(change);
    if (receivedAtMs - report.pumpChangedAtMs > STATUTORY_REPORTING_SLA_MS) late.set(change, report);
  }
  return late;
}

const changeId = ({ nodeId, fuelType, pumpChangedAtMs }: PriceReport) => `${nodeId}|${fuelType}|${pumpChangedAtMs}`;
