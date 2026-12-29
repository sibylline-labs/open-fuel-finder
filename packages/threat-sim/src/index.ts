import { boundaryErosion } from "./boundary-erosion.ts";
import { floatDrift } from "./float-drift.ts";
import { forgedMandate } from "./forged-mandate.ts";
import { pumpPoison } from "./pump-poison.ts";
import type { Scenario } from "./scenario.ts";
import { staleRollback } from "./stale-rollback.ts";

export * from "./replies.ts";
export * from "./scenario.ts";
export * from "./trader.ts";
export * from "./world.ts";

export const SCENARIOS: readonly Scenario[] = [forgedMandate, staleRollback, pumpPoison, floatDrift, boundaryErosion];
