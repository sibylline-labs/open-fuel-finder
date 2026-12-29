/** The finder's inputs, kept in the address so a search can be shared. */

export const FUELS = ["E10", "E5", "B7_STANDARD"] as const;
export type Fuel = (typeof FUELS)[number];
export type Mode = "nearby" | "route";

export interface FinderSearch {
  readonly mode?: Mode;
  readonly near?: string;
  readonly from?: string;
  readonly to?: string;
  readonly fuel?: Fuel;
  readonly litres?: string;
  readonly mpg?: string;
}
export type Finder = Required<FinderSearch>;

/** What a first visit searches for. */
export const FIRST_SEARCH: Finder = {
  mode: "nearby",
  near: "Manchester",
  from: "Manchester",
  to: "Leeds",
  fuel: "E10",
  litres: "40",
  mpg: "40",
};

const MAX_TEXT = 40;

/** An address can hold anything: text is trimmed and shortened, and an unknown fuel or mode is dropped. */
export function readFinderSearch(raw: Readonly<Record<string, unknown>>): FinderSearch {
  const text = (key: "near" | "from" | "to" | "litres" | "mpg") => {
    const value = raw[key];
    if (typeof value !== "string") return {};
    const trimmed = value.trim().slice(0, MAX_TEXT);
    return trimmed === "" ? {} : { [key]: trimmed };
  };
  const fuel = FUELS.find((known) => known === raw["fuel"]);
  return {
    ...(raw["mode"] === "route" && { mode: "route" as const }),
    ...text("near"),
    ...text("from"),
    ...text("to"),
    ...(fuel && { fuel }),
    ...text("litres"),
    ...text("mpg"),
  };
}
