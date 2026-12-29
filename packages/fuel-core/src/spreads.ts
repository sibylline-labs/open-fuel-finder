/** Median pump prices, and what motorway drivers pay over supermarket ones. */
import { fillCostPence, pence, tenthsPpl, type Pence, type TenthsPpl } from "./money.ts";
import type { ForecourtStation } from "./schema.ts";

/** Difference between two pump prices, in tenths of a penny per litre. May be negative. */
export type TenthsPplDelta = number & { readonly __brand: "TenthsPplDelta" };

export type ForecourtSegment = "motorway" | "supermarket" | "other";

export interface PriceSample {
  readonly segment: ForecourtSegment;
  readonly priceTenthsPpl: TenthsPpl;
}

export interface SegmentPrices {
  readonly stations: number;
  /** Null when the segment has no stations. */
  readonly medianTenthsPpl: TenthsPpl | null;
}

export interface PriceSpread {
  readonly all: SegmentPrices;
  readonly motorway: SegmentPrices;
  readonly supermarket: SegmentPrices;
  /** Motorway median less supermarket median. Null when either is missing. */
  readonly spreadTenthsPpl: TenthsPplDelta | null;
  /** The same spread over a whole fill. */
  readonly spreadPencePerFill: Pence | null;
}

/** A supermarket-branded pump on a motorway counts as motorway: its drivers have no other choice. */
export function segmentOf({
  isMotorway,
  isSupermarket,
}: Pick<ForecourtStation, "isMotorway" | "isSupermarket">): ForecourtSegment {
  if (isMotorway) return "motorway";
  return isSupermarket ? "supermarket" : "other";
}

/** Middle price, or the mean of the middle two with a half rounded up. Null when there are none. */
export function medianTenthsPpl(prices: readonly TenthsPpl[]): TenthsPpl | null {
  const sorted = prices.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle];
  if (upper === undefined) return null;
  if (sorted.length % 2 === 1) return upper;
  return tenthsPpl(Math.floor((sorted[middle - 1]! + upper + 1) / 2));
}

export function summariseSpread(samples: readonly PriceSample[], litres: number): PriceSpread {
  const summarise = (segment?: ForecourtSegment): SegmentPrices => {
    const prices = samples
      .filter((sample) => segment === undefined || sample.segment === segment)
      .map(({ priceTenthsPpl }) => priceTenthsPpl);
    return { stations: prices.length, medianTenthsPpl: medianTenthsPpl(prices) };
  };
  const motorway = summarise("motorway");
  const supermarket = summarise("supermarket");
  const dear = motorway.medianTenthsPpl;
  const cheap = supermarket.medianTenthsPpl;
  const comparable = dear !== null && cheap !== null;
  return {
    all: summarise(),
    motorway,
    supermarket,
    spreadTenthsPpl: comparable ? ((dear - cheap) as TenthsPplDelta) : null,
    spreadPencePerFill: comparable
      ? pence(fillCostPence(dear, litres) - fillCostPence(cheap, litres))
      : null,
  };
}
