import { runDst } from "@sibylline-labs/hera/testing/dst";
import {
  VALUE_CONSERVATION_KIND,
  valueConservationObligationId,
  type DstAttestationV1,
} from "@sibylline-labs/hera/testing/dst/obligations";
import { CI_SEEDS } from "./catalogue.ts";
import { makePriceConservationSuite } from "./conservation-suite.ts";

export interface AttestationSubject {
  /** The commit whose code ran. */
  readonly commitSha: string;
  /** SHA-256 of the suite and rule sources that ran. */
  readonly suiteHash: string;
}

/**
 * Answers the simulation test `pragma.ts` owes for the aggregator: value conservation of
 * `ForecourtPriceSubmission`. Hera's stock runner for this kind proves a card wallet's ledger, so
 * this runs the registry's own suite and reports it in the same `dst-attestation@1` form.
 */
export function attestPriceConservation({ commitSha, suiteHash }: AttestationSubject): DstAttestationV1 {
  const report = runDst(makePriceConservationSuite(), { seeds: { start: 1, count: CI_SEEDS } });
  const found = report.shrunkCounterexample;
  return {
    schema: "dst-attestation@1",
    commitSha,
    suiteHash,
    results: [
      {
        obligationId: valueConservationObligationId("open-fuel-finder-aggregator", "ForecourtPriceSubmission"),
        kind: VALUE_CONSERVATION_KIND,
        status: report.status,
        seedsRun: report.seedsRun,
        seedRange: report.seedRange,
        regressionSeedsPassed: report.regressionSeedsPassed,
        durationMs: Math.round(report.durationMs),
        ...(found && {
          shrunkCounterexample: {
            seed: found.seed,
            minimalSteps: found.minimalSteps,
            invariantViolated: found.invariantViolated,
            reproCommand: found.reproCommand,
          },
        }),
      },
    ],
  };
}
