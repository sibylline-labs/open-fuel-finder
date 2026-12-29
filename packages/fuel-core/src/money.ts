/** Branded integer tenths of a penny per litre (e.g. 1427 = 142.7p/L = "0142.7000" on Fuel Finder API v1.3). */
export type TenthsPpl = number & { readonly __brand: "TenthsPpl" };

/** Branded integer pence for total fill cost and detour-adjusted savings. */
export type Pence = number & { readonly __brand: "Pence" };

export function tenthsPpl(value: number): TenthsPpl {
  if (!Number.isSafeInteger(value) || value < 500 || value > 5000) {
    throw new RangeError(`Expected UK pump price in tenths of a penny [500..5000], got ${value}`);
  }
  return value as TenthsPpl;
}

export function pence(value: number): Pence {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`Expected safe integer pence, got ${value}`);
  }
  return value as Pence;
}

/** Parses UK Fuel Finder API v1.3 decimal string ("0142.7000" or "142.7") into integer TenthsPpl without floats. */
export function parseFuelFinderPrice(wire: string): TenthsPpl {
  const m = /^\s*0*(\d{2,3})(?:\.(\d)\d*)?\s*$/.exec(wire);
  if (!m) {
    throw new RangeError(`Invalid UK Fuel Finder price wire string: "${wire}"`);
  }
  const wholePence = Number.parseInt(m[1]!, 10);
  const tenth = m[2] ? Number.parseInt(m[2], 10) : 0;
  return tenthsPpl(wholePence * 10 + tenth);
}

/** Formats integer TenthsPpl to UK Fuel Finder API v1.3 wire format ("0142.7000"). */
export function formatFuelFinderWire(ppl: TenthsPpl): string {
  const whole = Math.floor(ppl / 10);
  const tenth = ppl % 10;
  return `${String(whole).padStart(4, "0")}.${tenth}000`;
}

/** Exact integer pence cost to dispense `litres` at `ppl` tenths-of-a-penny per litre (rounded to nearest penny). */
export function fillCostPence(ppl: TenthsPpl, litres: number): Pence {
  if (!Number.isSafeInteger(litres) || litres < 0) {
    throw new RangeError(`Expected non-negative integer litres, got ${litres}`);
  }
  return pence(Math.floor((ppl * litres + 5) / 10));
}
