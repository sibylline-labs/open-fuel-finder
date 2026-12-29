/**
 * The forecourt registry over a simulated node's storage. Decisions come from the aggregator's own
 * `judge`; this file supplies what its SQL does, and the bugs a suite can switch on.
 */
import type { DoStorage, DstSuspend } from "@sibylline-labs/hera/testing/dst";
import { judge, type Held, type PriceReport, type RefusalCode } from "@open-fuel-finder/aggregator/rules";

export type TwinBug =
  /** Publishes whatever arrived last. */
  | "last-write-wins"
  /** Reads the published price, waits, then writes: another report can land in between. */
  | "check-then-write"
  /** Skips the price bounds, so a slipped digit is published. */
  | "no-price-bounds"
  /** Checks lateness only on reports it publishes. */
  | "audits-only-published"
  /** Records lateness in a second write, which a crash can lose. */
  | "audits-after-commit"
  /** Times each report alone, so confirming a price already reported on time reads as late. */
  | "ignores-earlier-report"
  /** Orders pages by publish time, so a new price moves unread forecourts behind the reader. */
  | "pages-by-recency"
  /** Filters an incremental pull on when the pump changed, which hides late reports. */
  | "filters-by-pump-change"
  /** Dates a price by the wall clock, which can step back behind a finished pull. */
  | "wall-clock-publish"
  /** Keeps prices in whole pence. */
  | "rounds-to-pence"
  /** Records a retry as a new report. */
  | "records-retries-twice"
  /** Answers a superseded report without recording it. */
  | "drops-superseded";

export interface Receipt extends PriceReport {
  readonly receivedAtMs: number;
  readonly lateMinutes: number | null;
}
export type Quote = PriceReport;
interface Forecourt {
  readonly ordinal: number;
  readonly registeredAtMs: number;
  readonly pricesPublishedAtMs: number | null;
}

export type TwinOutcome =
  | { readonly outcome: "published" | "superseded"; readonly lateMinutes: number | null }
  | { readonly outcome: "duplicate" }
  | { readonly outcome: "refused"; readonly code: RefusalCode };

export interface TwinPage {
  readonly records: readonly { readonly nodeId: string; readonly quotes: readonly Quote[] }[];
  readonly nextStartMs: number;
}

const gradeKey = ({ nodeId, fuelType }: Pick<PriceReport, "nodeId" | "fuelType">) => `${nodeId}|${fuelType}`;

export function registerForecourts(storage: DoStorage, nodeIds: readonly string[], registeredAtMs: number): void {
  nodeIds.forEach((nodeId, index) => {
    storage.put(`forecourt:${nodeId}`, {
      ordinal: index + 1,
      registeredAtMs,
      pricesPublishedAtMs: null,
    } satisfies Forecourt);
  });
}

export const readReceipts = (storage: DoStorage): readonly Receipt[] =>
  storage.list<Receipt>("receipt:").map(([, receipt]) => receipt);

export const readQuotes = (storage: DoStorage): readonly Quote[] =>
  storage.list<Quote>("quote:").map(([, quote]) => quote);

/** Takes one report. Everything before the first `yield` commits together, as one transaction does. */
export function* submitReport(
  storage: DoStorage,
  report: PriceReport,
  now: () => number,
  bug?: TwinBug,
): Generator<DstSuspend, TwinOutcome, unknown> {
  const wallClockMs = now();
  const receivedAtMs =
    bug === "wall-clock-publish" ? wallClockMs : Math.max(wallClockMs, storage.get<number>("clock") ?? 0);
  storage.put("clock", receivedAtMs);

  const grade = gradeKey(report);
  const receiptKey = `receipt:${grade}|${report.reportedAtMs}`;
  const forecourt = storage.get<Forecourt>(`forecourt:${report.nodeId}`);
  const published = storage.get<Quote>(`quote:${grade}`);
  const received = storage.list<Receipt>(`receipt:${grade}|`);
  const held: Held = {
    registeredAtMs: forecourt?.registeredAtMs ?? null,
    publishedReportedAtMs: bug === "last-write-wins" ? null : (published?.reportedAtMs ?? null),
    sameInstant: storage.get<Receipt>(receiptKey) ?? null,
    changeAlreadyReported:
      bug !== "ignores-earlier-report" &&
      received.some(
        ([, r]) => r.pumpChangedAtMs === report.pumpChangedAtMs && r.priceTenthsPpl === report.priceTenthsPpl,
      ),
  };
  let judgement = judge(report, held, receivedAtMs);
  if (bug === "no-price-bounds" && judgement.kind === "refused" && judgement.code === "price-out-of-bounds") {
    judgement = judge({ ...report, priceTenthsPpl: 1000 }, held, receivedAtMs);
  }
  if (judgement.kind === "refused") return { outcome: "refused", code: judgement.code };
  if (judgement.kind === "duplicate") {
    if (bug === "records-retries-twice") {
      storage.put(`${receiptKey}#${received.length}`, storage.get<Receipt>(receiptKey));
    }
    return { outcome: "duplicate" };
  }

  if (bug === "check-then-write") yield;
  const { publishes, lateMinutes } = judgement;
  const kept: PriceReport =
    bug === "rounds-to-pence" ? { ...report, priceTenthsPpl: Math.round(report.priceTenthsPpl / 10) * 10 } : report;
  const isAudited = bug !== "audits-after-commit" && (publishes || bug !== "audits-only-published");
  if (publishes || bug !== "drops-superseded") {
    storage.put(receiptKey, { ...kept, receivedAtMs, lateMinutes: isAudited ? lateMinutes : null } satisfies Receipt);
  }
  if (publishes && forecourt) {
    storage.put(`quote:${grade}`, kept satisfies Quote);
    storage.put(`forecourt:${report.nodeId}`, { ...forecourt, pricesPublishedAtMs: receivedAtMs } satisfies Forecourt);
  }
  if (bug === "audits-after-commit") {
    yield;
    storage.put(receiptKey, { ...kept, receivedAtMs, lateMinutes } satisfies Receipt);
  }
  return { outcome: publishes ? "published" : "superseded", lateMinutes };
}

/** One page of the forecourts priced since `effectiveStartMs`, or of all of them when it is null. */
export function readPage(
  storage: DoStorage,
  request: { readonly batch: number; readonly effectiveStartMs: number | null },
  pageSize: number,
  bug?: TwinBug,
): TwinPage {
  const start = request.effectiveStartMs ?? 0;
  const quotes = readQuotes(storage);
  const quotesOf = (nodeId: string) => quotes.filter((quote) => quote.nodeId === nodeId);
  const recencyOf = ([, site]: readonly [string, Forecourt]) => site.pricesPublishedAtMs ?? 0;
  const matching = storage
    .list<Forecourt>("forecourt:")
    .filter(([key, { pricesPublishedAtMs }]) =>
      bug === "filters-by-pump-change"
        ? quotesOf(key.slice("forecourt:".length)).some((quote) => quote.pumpChangedAtMs >= start)
        : pricesPublishedAtMs !== null && pricesPublishedAtMs >= start,
    )
    .toSorted((a, b) => (bug === "pages-by-recency" ? recencyOf(a) - recencyOf(b) : a[1].ordinal - b[1].ordinal));
  const from = (request.batch - 1) * pageSize;
  return {
    records: matching.slice(from, from + pageSize).map(([key]) => {
      const nodeId = key.slice("forecourt:".length);
      return { nodeId, quotes: quotesOf(nodeId) };
    }),
    nextStartMs: storage.get<number>("clock") ?? 0,
  };
}
