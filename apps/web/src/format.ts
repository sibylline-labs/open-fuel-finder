/** Money and distance as people read them, worked out from whole numbers. */

/** 1427 tenths of a penny as `142.7`. */
export function pplText(tenths: number): string {
  const size = Math.abs(tenths);
  return `${tenths < 0 ? "−" : ""}${Math.floor(size / 10)}.${size % 10}`;
}

/** 5763 pence as `£57.63`, with thousands separated. */
export function poundsText(pence: number): string {
  const digits = String(Math.abs(pence)).padStart(3, "0");
  const pounds = digits.slice(0, -2).replace(/\B(?=(\d{3})+$)/g, ",");
  return `${pence < 0 ? "−" : ""}£${pounds}.${digits.slice(-2)}`;
}

/** 360000000 pence as `£3,600,000`, for sums that are whole pounds. */
export function wholePoundsText(pence: number): string {
  return poundsText(pence).replace(/\.00$/, "");
}

/** Metres as miles to one decimal place. */
export function milesText(metres: number): string {
  const tenths = Math.round((metres * 10) / 1609.344);
  return `${Math.floor(tenths / 10)}.${tenths % 10}`;
}

/** Reads a typed pump price of up to four whole digits and one decimal into tenths of a penny. */
export function readTenths(typed: string): number | null {
  const [, whole, tenth = "0"] = /^\s*(\d{1,4})(?:\.(\d))?\s*p?\s*$/.exec(typed) ?? [];
  return whole === undefined ? null : Number(whole) * 10 + Number(tenth);
}
