/** Every suite with the bugs that must break it, for CI and the browser DST Seed Lab. */
import { runDst, type DstMessage, type DstReport, type DstRunOptions, type DstSuite } from "@sibylline-labs/hera/testing/dst";
import { makeBreachAuditSuite } from "./breach-suite.ts";
import { makePriceConservationSuite } from "./conservation-suite.ts";
import { makeMonotonicPriceSuite } from "./monotonic-suite.ts";
import type { TwinBug } from "./registry-twin.ts";
import { makeSnapshotSuite } from "./snapshot-suite.ts";

export type SuiteId =
  | "mft-monotonic-price-timestamps"
  | "cma-sla-breach-zero-loss"
  | "batch-cursor-snapshot-consistency"
  | "price-value-conservation";

export interface TwinSuite {
  readonly id: SuiteId;
  /** What a pass shows. */
  readonly claim: string;
  /** Bugs that can be switched on; each must make the suite fail. */
  readonly bugs: readonly TwinBug[];
  /** Runs the suite, with one bug switched on if given. */
  readonly run: (options?: DstRunOptions, bug?: TwinBug) => DstReport<DstMessage>;
}

/** Seeds each suite runs in CI. */
export const CI_SEEDS = 1_000;

const runnerOf =
  <M extends DstMessage, Reply>(make: (bug?: TwinBug) => DstSuite<M, undefined, Reply>): TwinSuite["run"] =>
  (options, bug) =>
    runDst(make(bug), options);

export const TWIN_SUITES: readonly TwinSuite[] = [
  {
    id: "mft-monotonic-price-timestamps",
    claim: "The newest valid report is what is published, whatever order reports arrive in.",
    bugs: ["last-write-wins", "check-then-write", "no-price-bounds"],
    run: runnerOf(makeMonotonicPriceSuite),
  },
  {
    id: "cma-sla-breach-zero-loss",
    claim: "Every report over 30 minutes late is recorded once, and no on-time trader is accused.",
    bugs: ["audits-only-published", "audits-after-commit", "ignores-earlier-report"],
    run: runnerOf(makeBreachAuditSuite),
  },
  {
    id: "batch-cursor-snapshot-consistency",
    claim: "A finished pull misses no price published before it began.",
    bugs: ["pages-by-recency", "filters-by-pump-change", "wall-clock-publish"],
    run: runnerOf(makeSnapshotSuite),
  },
  {
    id: "price-value-conservation",
    claim: "Every tenth of a penny reported is recorded once, unchanged, and is what gets published.",
    bugs: ["rounds-to-pence", "records-retries-twice", "drops-superseded"],
    run: runnerOf(makePriceConservationSuite),
  },
];
