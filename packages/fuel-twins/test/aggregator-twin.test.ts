import { describe, expect, test } from "bun:test";
import { HeraDst } from "@sibylline-labs/hera/testing/dst";
import { makeMftAggregatorDstSuite } from "../src/index.ts";

describe("MftAggregatorTwin DST", () => {
  // admits: proves stale/reordered EPOS pushes never regress newer pump prices across 250 fault-injected seeds; no static type or lint rung checks concurrent message reordering
  test("enforces monotonic timestamps and price bounds across 250 fault-injected seeds", () => {
    const report = HeraDst.run(makeMftAggregatorDstSuite(), {
      seeds: { start: 1, count: 250 },
    });
    HeraDst.assertPassed(report);
    expect(report.status).toBe("pass");
    expect(report.seedsRun).toBe(250);
  });
});
