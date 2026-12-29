import type { DstSuite } from "@sibylline-labs/hera/testing/dst";
import { readQuotes, readReceipts, type TwinBug, type TwinOutcome } from "./registry-twin.ts";
import {
  acceptedArrivals,
  deliverReport,
  describeReport,
  generateReports,
  makeNodeStorage,
  reportId,
  type ReportMessage,
} from "./workload.ts";

const sum = (prices: readonly number[]) => prices.reduce((total, price) => total + price, 0);

/**
 * Every tenth of a penny a trader reports is recorded once, unchanged, and is what gets published:
 * nothing is rounded, dropped or counted twice. Discharges the aggregator's `value-conservation` duty.
 */
export function makePriceConservationSuite(bug?: TwinBug): DstSuite<ReportMessage, undefined, TwinOutcome> {
  return {
    name: "price-value-conservation",
    boot: () => undefined,
    storage: makeNodeStorage,
    generate: (random) =>
      generateReports(random, {
        forecourts: 3,
        grades: ["E10", "E5", "B7_STANDARD"],
        changes: 20,
        lateRate: 0.3,
        resendRate: 0.3,
        slipRate: 0.1,
      }),
    handle: (ctx, message) => deliverReport(ctx, message, bug),
    invariants: {
      "published-price-was-reported": (world) => {
        const reported = new Map(
          acceptedArrivals(world.node("witness").storage).map(({ report }) => [reportId(report), report]),
        );
        const altered = readQuotes(world.node().storage).find(
          (quote) => reported.get(reportId(quote))?.priceTenthsPpl !== quote.priceTenthsPpl,
        );
        return altered === undefined || `no trader reported ${describeReport(altered)}`;
      },
    },
    settled: {
      "tenths-in-equal-tenths-recorded": (world) => {
        const reported = sum(
          acceptedArrivals(world.node("witness").storage).map(({ report }) => report.priceTenthsPpl),
        );
        const recorded = sum(readReceipts(world.node().storage).map((receipt) => receipt.priceTenthsPpl));
        return reported === recorded || `traders reported ${reported} tenths in total and ${recorded} are recorded`;
      },
    },
  };
}
