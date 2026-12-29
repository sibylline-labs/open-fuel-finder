/** What a fill-up costs once the fuel burned driving to the pump is counted. */
import { fillCostPence, pence, type Pence, type TenthsPpl } from "./money.ts";

/** Whole tenths, so 45.5 mpg is `{ unit: "mpg", tenths: 455 }`. Miles per imperial gallon. */
export interface FuelEconomy {
  readonly unit: "mpg" | "l/100km";
  readonly tenths: number;
}

export interface FillUp {
  readonly litres: number;
  readonly economy: FuelEconomy;
}

export interface FuelStop<Station> {
  readonly station: Station;
  readonly priceTenthsPpl: TenthsPpl;
  /** Extra metres driven to use this station: there and back, or the detour from a route. */
  readonly driveMetres: number;
}

export interface CostedFuelStop<Station> extends FuelStop<Station> {
  readonly fillPence: Pence;
  readonly drivePence: Pence;
  readonly totalPence: Pence;
  /** Saved at the pump against the baseline, before the drive. */
  readonly pumpSavingPence: Pence;
  /** Saved against the baseline after the drive. Negative when the trip costs more than it saves. */
  readonly netSavingPence: Pence;
  /** Cheaper at the pump, dearer overall. */
  readonly falseEconomy: boolean;
}

export interface RankedFuelStops<Station> {
  /** The station needing the least driving, which every saving is measured against. */
  readonly baseline: CostedFuelStop<Station>;
  /** Cheapest overall first. */
  readonly stops: readonly CostedFuelStop<Station>[];
}

function wholeNumber(value: number, name: string, min: number): bigint {
  if (!Number.isSafeInteger(value) || value < min) {
    throw new RangeError(`Expected ${name} to be a whole number of at least ${min}, got ${value}`);
  }
  return BigInt(value);
}

/**
 * Cost of the fuel burned over `metres`, priced at `ppl`. Rounds up to the penny, so a saving is
 * never overstated.
 */
export function driveCostPence(metres: number, ppl: TenthsPpl, economy: FuelEconomy): Pence {
  const distance = wholeNumber(metres, "metres", 0);
  const tenths = wholeNumber(economy.tenths, "economy tenths", 1);
  const price = BigInt(ppl);
  // 1 imperial gallon = 4.54609 litres and 1 mile = 1609.344 metres, both exact.
  const [numerator, denominator] =
    economy.unit === "mpg"
      ? [distance * price * 454_609n, 160_934_400n * tenths]
      : [distance * price * tenths, 10_000_000n];
  return pence(Number((numerator + denominator - 1n) / denominator));
}

/** Ranks stations by fill plus drive. A tie goes to the shorter drive. Null when there are none. */
export function rankFuelStops<Station>(
  candidates: readonly FuelStop<Station>[],
  { litres, economy }: FillUp,
): RankedFuelStops<Station> | null {
  const [first, ...rest] = candidates;
  if (first === undefined) return null;
  const nearest = rest.reduce(
    (best, stop) =>
      stop.driveMetres < best.driveMetres ||
      (stop.driveMetres === best.driveMetres && stop.priceTenthsPpl < best.priceTenthsPpl)
        ? stop
        : best,
    first,
  );
  const cost = (stop: FuelStop<Station>) => {
    const fillPence = fillCostPence(stop.priceTenthsPpl, litres);
    const drivePence = driveCostPence(stop.driveMetres, stop.priceTenthsPpl, economy);
    return { fillPence, drivePence, totalPence: pence(fillPence + drivePence) };
  };
  const reference = cost(nearest);
  const compare = (stop: FuelStop<Station>): CostedFuelStop<Station> => {
    const costs = cost(stop);
    const pumpSavingPence = pence(reference.fillPence - costs.fillPence);
    const netSavingPence = pence(reference.totalPence - costs.totalPence);
    return {
      ...stop,
      ...costs,
      pumpSavingPence,
      netSavingPence,
      falseEconomy: pumpSavingPence > 0 && netSavingPence < 0,
    };
  };
  return {
    baseline: compare(nearest),
    stops: candidates
      .map(compare)
      .toSorted((a, b) => a.totalPence - b.totalPence || a.driveMetres - b.driveMetres),
  };
}
