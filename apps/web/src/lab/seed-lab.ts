/** Runs the simulation suites a few seeds at a time, so the page stays usable while they run. */
import { TWIN_SUITES, type SuiteId } from "@open-fuel-finder/fuel-twins/catalogue";
import type { TwinBug } from "@open-fuel-finder/fuel-twins";
import type { DstCounterexample, DstMessage } from "@sibylline-labs/hera/dst";

export const SUITES = TWIN_SUITES;
export type { SuiteId, TwinBug };

export const MAX_SEEDS = 5000;
const CHUNK = 25;

export interface LabRequest {
  readonly suite: SuiteId;
  /** The bug to switch on, or null to test the real rules. */
  readonly bug: TwinBug | null;
  readonly firstSeed: number;
  readonly seeds: number;
}

export interface LabProgress {
  readonly seedsRun: number;
  readonly durationMs: number;
  readonly isDone: boolean;
  /** The smallest failing run, once one is found. */
  readonly failure: DstCounterexample<DstMessage> | null;
}

/** Yields after every chunk and stops at the first seed that fails. */
export function* runLab({ suite, bug, firstSeed, seeds }: LabRequest): Generator<LabProgress, void, void> {
  const chosen = SUITES.find(({ id }) => id === suite);
  if (!chosen) throw new RangeError(`No suite called ${suite}`);
  let seedsRun = 0;
  let durationMs = 0;
  while (seedsRun < seeds) {
    const count = Math.min(CHUNK, seeds - seedsRun);
    const report = chosen.run({ seeds: { start: firstSeed + seedsRun, count } }, bug ?? undefined);
    seedsRun += report.seedsRun;
    durationMs += report.durationMs;
    const failure = report.shrunkCounterexample ?? null;
    const isDone = failure !== null || seedsRun >= seeds;
    yield { seedsRun, durationMs, isDone, failure };
    if (isDone) return;
  }
}
