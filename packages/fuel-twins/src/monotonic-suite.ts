import type { DstSuite } from "@sibylline-labs/hera/testing/dst";
import { readQuotes, type Quote, type TwinBug, type TwinOutcome } from "./registry-twin.ts";
import {
  acceptedArrivals,
  crowdArrivals,
  deliverReport,
  describeReport,
  EPOCH_MS,
  generateReports,
  makeNodeStorage,
  type ReportMessage,
} from "./workload.ts";

/** When a till that was offline reconnects and sends everything it held. */
const RECONNECTS = [20, 45, 70, 95, 120, 150].map((minute) => EPOCH_MS + minute * 60_000);

/** However reports are delayed, repeated or reordered, the newest valid one is what is published. */
export function makeMonotonicPriceSuite(bug?: TwinBug): DstSuite<ReportMessage, undefined, TwinOutcome> {
  return {
    name: "mft-monotonic-price-timestamps",
    boot: () => undefined,
    storage: makeNodeStorage,
    // Few grades and many changes, so reports for one price keep colliding.
    generate: (random) =>
      crowdArrivals(
        random,
        generateReports(random, {
          forecourts: 2,
          grades: ["E10", "B7_STANDARD"],
          changes: 20,
          lateRate: 0.3,
          resendRate: 0.2,
          slipRate: 0.1,
        }),
        RECONNECTS,
      ),
    handle: (ctx, message) => deliverReport(ctx, message, bug),
    invariants: {
      "published-price-is-plausible": (world) => {
        const slipped = readQuotes(world.node().storage).find((q) => q.priceTenthsPpl < 500 || q.priceTenthsPpl > 5000);
        return slipped === undefined || `published ${describeReport(slipped)}`;
      },
    },
    settled: {
      "newest-report-is-published": (world) => {
        const newest = new Map<string, Quote>();
        for (const { report } of acceptedArrivals(world.node("witness").storage)) {
          const key = `${report.nodeId}|${report.fuelType}`;
          const held = newest.get(key);
          if (!held || report.reportedAtMs > held.reportedAtMs) newest.set(key, report);
        }
        const published = new Map(readQuotes(world.node().storage).map((q) => [`${q.nodeId}|${q.fuelType}`, q]));
        for (const [key, report] of newest) {
          const shown = published.get(key);
          if (shown?.reportedAtMs !== report.reportedAtMs) {
            return `published ${shown ? describeReport(shown) : "nothing"}; the newest is ${describeReport(report)}`;
          }
        }
        return published.size === newest.size || "a price is published that no trader reported";
      },
    },
  };
}
