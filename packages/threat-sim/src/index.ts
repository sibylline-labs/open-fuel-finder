import { boundaryErosion } from "./boundary-erosion.ts";
import { floatDrift } from "./float-drift.ts";
import { forgedMandate } from "./forged-mandate.ts";
import { pumpPoison } from "./pump-poison.ts";
import type { Scenario } from "./scenario.ts";
import { selfEnrolment } from "./self-enrolment.ts";
import { spentMandate } from "./spent-mandate.ts";
import { staleRollback } from "./stale-rollback.ts";
import { tokenlessMandate } from "./tokenless-mandate.ts";

export * from "./replies.ts";
export * from "./scenario.ts";
export * from "./trader.ts";
export * from "./world.ts";

export const SCENARIOS: readonly Scenario[] = [
  forgedMandate,
  tokenlessMandate,
  spentMandate,
  selfEnrolment,
  staleRollback,
  pumpPoison,
  floatDrift,
  boundaryErosion,
];
