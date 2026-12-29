/**
 * One forecourt's registry for the 30-minute simulator. Reports are judged by the aggregator's own
 * rules, over the same in-memory twin the simulation suites run. Nothing is sent anywhere.
 */
import {
  readQuotes,
  readReceipts,
  registerForecourts,
  submitReport,
  type TwinOutcome,
} from "@open-fuel-finder/fuel-twins/registry-twin";
import {
  encodeFuelPrices,
  parsePumpPrice,
  type PfsPriceRecord,
  type TenthsPpl,
} from "@open-fuel-finder/fuel-core";
import { makeMemoryDoStorage } from "@sibylline-labs/hera/dst";
import { pplText } from "../format.ts";

const MINUTE_MS = 60_000;
/** 9 am on the simulator's day. */
export const DAY_START_MS = Date.UTC(2027, 0, 5, 9);
const NODE_ID = "a".repeat(64);
const TRADING_NAME = "Example Services";

/** One report, with each moment in minutes after 9 am. */
export interface Sent {
  readonly priceTenthsPpl: number;
  /** When the price on the pump changed. */
  readonly pumpChangedMin: number;
  /** When the trader's system says it reported the change. */
  readonly stampedMin: number;
  /** When the report reached the registry. */
  readonly receivedMin: number;
}

export interface Judged {
  readonly sent: Sent;
  readonly outcome: TwinOutcome;
}

export interface RegistryView {
  readonly log: readonly Judged[];
  readonly publishedTenthsPpl: number | null;
  /** Reports on the regulator's list. */
  readonly breaches: number;
}

/** Replays every report in the order given, from an empty registry. */
export function replay(reports: readonly Sent[]): RegistryView {
  const storage = makeMemoryDoStorage();
  registerForecourts(storage, [NODE_ID], DAY_START_MS - 24 * 60 * MINUTE_MS);
  const at = (minutes: number) => DAY_START_MS + minutes * MINUTE_MS;
  const log = reports.map((sent): Judged => {
    const run = submitReport(
      storage,
      {
        nodeId: NODE_ID,
        fuelType: "E10",
        priceTenthsPpl: sent.priceTenthsPpl,
        pumpChangedAtMs: at(sent.pumpChangedMin),
        reportedAtMs: at(sent.stampedMin),
      },
      () => at(sent.receivedMin),
    ).next();
    if (!run.done) throw new Error("the registry waits only when a bug is switched on");
    return { sent, outcome: run.value };
  });
  return {
    log,
    publishedTenthsPpl: readQuotes(storage)[0]?.priceTenthsPpl ?? null,
    breaches: readReceipts(storage).filter(({ lateMinutes }) => lateMinutes !== null).length,
  };
}

const onTime: Sent = { priceTenthsPpl: 1427, pumpChangedMin: 0, stampedMin: 1, receivedMin: 12 };

export const SCENARIOS = {
  "on-time": [onTime],
  "one-minute-over": [{ ...onTime, receivedMin: 31 }],
  "stale-retry": [
    { priceTenthsPpl: 1439, pumpChangedMin: 20, stampedMin: 21, receivedMin: 25 },
    { priceTenthsPpl: 1427, pumpChangedMin: 0, stampedMin: 1, receivedMin: 50 },
  ],
  "sent-twice": [onTime, { ...onTime, receivedMin: 45 }],
  "slipped-digit": [{ ...onTime, priceTenthsPpl: 99_999 }],
  "future-dated": [{ ...onTime, stampedMin: 40 }],
} as const satisfies Readonly<Record<string, readonly Sent[]>>;
export type ScenarioId = keyof typeof SCENARIOS;
export const SCENARIO_IDS = Object.keys(SCENARIOS) as readonly ScenarioId[];

const iso = (minutes: number) => new Date(DAY_START_MS + minutes * MINUTE_MS).toISOString();

/** The report as API v1.3 would carry it: the real encoder for a plausible price, the slip as typed otherwise. */
export function wireFor(sent: Sent): string {
  const plausible = parsePumpPrice(pplText(sent.priceTenthsPpl));
  const record: PfsPriceRecord = {
    nodeId: NODE_ID,
    tradingName: TRADING_NAME,
    prices: [
      {
        fuelType: "E10",
        priceTenthsPpl: plausible ?? (1000 as TenthsPpl),
        reportedAtIso: iso(sent.stampedMin),
        pumpChangedAtIso: iso(sent.pumpChangedMin),
      },
    ],
  };
  const page = [encodeFuelPrices(record)];
  const text = JSON.stringify(page, null, 2);
  return plausible === null ? text.replace("0100.0000", pplText(sent.priceTenthsPpl)) : text;
}
