import * as Schema from "effect/Schema";
import { isSlaBreached, type FuelGrade, type TenthsPpl } from "@open-fuel-finder/fuel-core";

/** A move of more than 2.0p per litre between two reports of one grade at one forecourt. */
export const PRICE_SWING_THRESHOLD_TENTHS = 20;

const Grade = Schema.Literals(["E10", "E5", "B7_STANDARD", "B7_PREMIUM", "B10", "HVO"]);

export const PriceSwingEvent = Schema.Struct({
  kind: Schema.Literal("price-swing"),
  eventId: Schema.String,
  nodeId: Schema.String,
  fuelType: Grade,
  previousTenthsPpl: Schema.Int,
  priceTenthsPpl: Schema.Int,
  deltaTenthsPpl: Schema.Int,
  reportedAtIso: Schema.String,
});
/** @pragma:obj srn:obj:fuel/price-swing#observed (entry) */
export type PriceSwingEvent = typeof PriceSwingEvent.Type;

export const RecordedBreachEvent = Schema.Struct({
  kind: Schema.Literal("sla-breach"),
  eventId: Schema.String,
  nodeId: Schema.String,
  fuelType: Grade,
  lagMinutes: Schema.Int,
  pumpChangedAtIso: Schema.String,
  reportedAtIso: Schema.String,
});
/** @pragma:obj srn:obj:fuel/breach-event#recorded (minted: open-fuel-finder-feed-ingest) */
export type RecordedBreachEvent = typeof RecordedBreachEvent.Type;

/** Every message on the `fuel-events` queue. Delivery is at least once; dedupe on `eventId`. */
export const FuelEvent = Schema.Union([PriceSwingEvent, RecordedBreachEvent]);
export type FuelEvent = typeof FuelEvent.Type;

/** One grade at one forecourt, as a source last reported it. */
export interface PriceObservation {
  readonly nodeId: string;
  readonly fuelType: FuelGrade;
  readonly priceTenthsPpl: TenthsPpl;
  readonly reportedAtMs: number;
  /** When the pump changed. Null when the source does not say, so no breach can be claimed. */
  readonly pumpChangedAtMs: number | null;
}

export type StoredQuote = Pick<PriceObservation, "priceTenthsPpl" | "reportedAtMs" | "pumpChangedAtMs">;

/** Whether an observation replaces the stored quote: only a strictly later report does. */
export function supersedes(next: PriceObservation, previous: StoredQuote | undefined): boolean {
  return previous === undefined || next.reportedAtMs > previous.reportedAtMs;
}

/**
 * The events a superseding observation raises.
 *
 * A first sighting raises none: it has no earlier price to swing from, and a baseline pull would
 * otherwise report every historic late submission as if it had just happened. A breach is raised
 * once per pump change, so a trader re-sending an unchanged price later is not a new breach.
 */
export function eventsFor(next: PriceObservation, previous: StoredQuote | undefined): readonly FuelEvent[] {
  if (previous === undefined) return [];
  const { nodeId, fuelType, priceTenthsPpl, reportedAtMs, pumpChangedAtMs } = next;
  const key = `${nodeId}:${fuelType}:${reportedAtMs}`;
  const reportedAtIso = new Date(reportedAtMs).toISOString();
  const events: FuelEvent[] = [];

  const deltaTenthsPpl = priceTenthsPpl - previous.priceTenthsPpl;
  if (Math.abs(deltaTenthsPpl) > PRICE_SWING_THRESHOLD_TENTHS) {
    events.push({
      kind: "price-swing",
      eventId: `swing:${key}`,
      nodeId,
      fuelType,
      previousTenthsPpl: previous.priceTenthsPpl,
      priceTenthsPpl,
      deltaTenthsPpl,
      reportedAtIso,
    });
  }
  if (
    pumpChangedAtMs !== null &&
    pumpChangedAtMs !== previous.pumpChangedAtMs &&
    isSlaBreached(pumpChangedAtMs, reportedAtMs)
  ) {
    events.push({
      kind: "sla-breach",
      eventId: `breach:${key}`,
      nodeId,
      fuelType,
      // Rounded up, so a breach one second past the limit never reads as a compliant 30 minutes.
      lagMinutes: Math.ceil((reportedAtMs - pumpChangedAtMs) / 60_000),
      pumpChangedAtIso: new Date(pumpChangedAtMs).toISOString(),
      reportedAtIso,
    });
  }
  return events;
}
