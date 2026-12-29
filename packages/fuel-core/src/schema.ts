import type { TenthsPpl } from "./money.ts";

export type FuelGrade = "E10" | "E5" | "B7_STANDARD" | "B7_PREMIUM" | "B10" | "HVO";

export interface ForecourtPriceEntry {
  readonly fuelType: FuelGrade;
  readonly priceTenthsPpl: TenthsPpl;
  readonly priceLastUpdatedIso: string;
}

export interface ForecourtStation {
  readonly nodeId: string;
  readonly tradingName: string;
  readonly brand: string;
  readonly postcode: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly isMotorway: boolean;
  readonly isSupermarket: boolean;
  readonly prices: readonly ForecourtPriceEntry[];
}

export const STATUTORY_REPORTING_SLA_MS = 30 * 60 * 1000;

export function isSlaBreached(pumpChangedAtMs: number, reportedAtMs: number): boolean {
  return reportedAtMs - pumpChangedAtMs > STATUTORY_REPORTING_SLA_MS;
}
