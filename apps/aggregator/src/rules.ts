/**
 * What the registry decides about one price report. Pure, so the Durable Object and the
 * simulation twins in `packages/fuel-twins` run the same code.
 */
import { isSlaBreached } from "@open-fuel-finder/fuel-core";
import type { FuelGrade } from "@open-fuel-finder/fuel-core";

/** Lowest and highest plausible pump price, in tenths of a penny. Outside it is a typing slip. */
export const PRICE_BOUNDS_TENTHS = { min: 500, max: 5000 } as const;

/** How far a trader's clock may run ahead of the registry's before a report is refused. */
export const MAX_CLOCK_LEAD_MS = 5 * 60_000;

/** Forecourts on one v1.3 page. */
export const PAGE_SIZE = 500;

/** One grade at one forecourt, as its trader reports it. */
export interface PriceReport {
  readonly nodeId: string;
  readonly fuelType: FuelGrade;
  readonly priceTenthsPpl: number;
  /** `price_last_updated`: when the trader says it reported the price. Orders reports. */
  readonly reportedAtMs: number;
  /** `price_change_effective_timestamp`: when the pump changed. */
  readonly pumpChangedAtMs: number;
}

export type RefusalCode =
  | "outside-mandate"
  | "above-mandate-price"
  | "unknown-forecourt"
  | "price-out-of-bounds"
  | "timestamp-order"
  | "timestamp-in-future"
  | "conflicting-report";

/** What the registry already holds that bears on a report. */
export interface Held {
  /** Null when the forecourt is not registered. */
  readonly registeredAtMs: number | null;
  /** Report time of the published price for this grade. */
  readonly publishedReportedAtMs: number | null;
  /** The report already received with this exact report time. */
  readonly sameInstant: Pick<PriceReport, "priceTenthsPpl" | "pumpChangedAtMs"> | null;
  /** Whether this pump change was already reported at this price. */
  readonly changeAlreadyReported: boolean;
}

export type Judgement =
  | { readonly kind: "refused"; readonly code: RefusalCode }
  | { readonly kind: "duplicate" }
  | {
      readonly kind: "accepted";
      /** False when a later report is already published: recorded, never shown. */
      readonly publishes: boolean;
      /** Whole minutes from pump change to receipt when over the statutory limit, else null. */
      readonly lateMinutes: number | null;
    };

const refused = (code: RefusalCode): Judgement => ({ kind: "refused", code });

/**
 * Lateness runs on the registry's clock, so a trader cannot backdate its way out of a breach. The
 * first report of a change at a price settles it: sending the same one again later is not a second
 * breach. A change from before the forecourt registered is timed from its registration.
 */
export function judge(report: PriceReport, held: Held, receivedAtMs: number): Judgement {
  const { priceTenthsPpl, reportedAtMs, pumpChangedAtMs } = report;
  if (held.registeredAtMs === null) return refused("unknown-forecourt");
  if (priceTenthsPpl < PRICE_BOUNDS_TENTHS.min || priceTenthsPpl > PRICE_BOUNDS_TENTHS.max) {
    return refused("price-out-of-bounds");
  }
  if (pumpChangedAtMs > reportedAtMs) return refused("timestamp-order");
  // Accepted, a far-future report would outrank every honest one after it.
  if (reportedAtMs > receivedAtMs + MAX_CLOCK_LEAD_MS) return refused("timestamp-in-future");
  if (held.sameInstant !== null) {
    const isSame =
      held.sameInstant.priceTenthsPpl === priceTenthsPpl && held.sameInstant.pumpChangedAtMs === pumpChangedAtMs;
    return isSame ? { kind: "duplicate" } : refused("conflicting-report");
  }
  const dueFromMs = Math.max(pumpChangedAtMs, held.registeredAtMs);
  const isLate = !held.changeAlreadyReported && isSlaBreached(dueFromMs, receivedAtMs);
  return {
    kind: "accepted",
    publishes: held.publishedReportedAtMs === null || reportedAtMs > held.publishedReportedAtMs,
    // Rounded up, so one second over never reads as a compliant 30 minutes.
    lateMinutes: isLate ? Math.ceil((receivedAtMs - dueFromMs) / 60_000) : null,
  };
}
