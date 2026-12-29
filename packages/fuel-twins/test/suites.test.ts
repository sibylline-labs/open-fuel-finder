import { describe, expect, test } from "bun:test";
import { assertDstPassed } from "@sibylline-labs/hera/testing/dst";
import { CI_SEEDS, TWIN_SUITES } from "../src/index.ts";

const SEEDS = { seeds: { start: 1, count: CI_SEEDS } };

describe.each([...TWIN_SUITES])("$id", ({ run, bugs }) => {
  // admits: integration: the registry's rules under 1,000 schedules of delay, crash, retry and clock step; no type sees message order
  test("holds across 1,000 seeds", () => {
    const report = run(SEEDS);
    assertDstPassed(report);
    expect(report.seedsRun).toBe(CI_SEEDS);
  });

  // admits: integration: a suite that cannot fail proves nothing; each bug here is a plausible wrong implementation it has to catch
  test.each([...bugs])("catches %s", (bug) => {
    const { status, shrunkCounterexample } = run(SEEDS, bug);
    expect(status).toBe("fail");
    // Small enough to read is what makes a counterexample worth showing.
    expect(shrunkCounterexample?.minimalSteps.length).toBeLessThanOrEqual(8);
  });
});
