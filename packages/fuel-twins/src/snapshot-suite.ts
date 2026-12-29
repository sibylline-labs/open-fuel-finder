import type { DoStorage, DstContext, DstSuite, DstSuspend } from "@sibylline-labs/hera/testing/dst";
import { readPage, readQuotes, type Quote, type TwinBug, type TwinOutcome } from "./registry-twin.ts";
import {
  crowdArrivals,
  deliverReport,
  describeReport,
  EPOCH_MS,
  generateReports,
  makeNodeStorage,
  stepClock,
  type ClockStepMessage,
  type ReportMessage,
} from "./workload.ts";

/** An Information Recipient reading every page: all prices the first time, then what is new. */
export interface PullMessage {
  readonly op: "pull";
  readonly startsAtMs: number;
}
export type SnapshotMessage = ReportMessage | PullMessage | ClockStepMessage;

export type SnapshotReply = TwinOutcome | { readonly pages: number } | { readonly offsetMs: number };

const RECIPIENT = "recipient";
const PAGE_SIZE = 3;
const PULL_EVERY_MS = 20 * 60_000;
const PULLS = 8;

const gradeOf = (quote: Quote) => `${quote.nodeId}|${quote.fuelType}`;

function keepNewest(storage: DoStorage, quotes: Iterable<Quote>): void {
  for (const quote of quotes) {
    const held = storage.get<Quote>(`view:${gradeOf(quote)}`);
    if (!held || quote.reportedAtMs > held.reportedAtMs) storage.put(`view:${gradeOf(quote)}`, quote);
  }
}

function* pull(
  ctx: DstContext<undefined>,
  message: PullMessage,
  bug: TwinBug | undefined,
): Generator<DstSuspend, { readonly pages: number }, unknown> {
  const waitMs = message.startsAtMs - ctx.now();
  if (waitMs > 0) yield waitMs;
  const registry = ctx.peer("main").storage;
  const publishedAtStart = readQuotes(registry);
  const effectiveStartMs = ctx.storage.get<number>("next-start") ?? null;
  const received: Quote[] = [];
  let nextStartMs = 0;
  let batch = 1;
  for (; ; batch++) {
    const page = readPage(registry, { batch, effectiveStartMs }, PAGE_SIZE, bug);
    if (batch === 1) nextStartMs = page.nextStartMs;
    received.push(...page.records.flatMap((record) => record.quotes));
    if (page.records.length < PAGE_SIZE) break;
    // Between two pages, traders keep reporting.
    yield;
  }
  keepNewest(ctx.storage, received);
  ctx.storage.put("next-start", nextStartMs);
  for (const quote of publishedAtStart) ctx.storage.put(`owed:${gradeOf(quote)}`, quote);
  return { pages: batch };
}

/** A finished pull never misses a price published before it began, whatever changed while it ran. */
export function makeSnapshotSuite(bug?: TwinBug): DstSuite<SnapshotMessage, undefined, SnapshotReply> {
  return {
    name: "batch-cursor-snapshot-consistency",
    boot: () => undefined,
    storage: makeNodeStorage,
    generate: (random) => {
      const pulls = Array.from({ length: PULLS }, (_, i) => EPOCH_MS + (i + 1) * PULL_EVERY_MS);
      const reports = generateReports(random, {
        forecourts: 8,
        grades: ["E10"],
        changes: 24,
        lateRate: 0.4,
        resendRate: 0,
        slipRate: 0,
      });
      const clockSteps = pulls.map((pullAtMs) => ({
        actor: "registry-host",
        message: {
          op: "clock-step",
          atMs: pullAtMs + random.int(-60, 60),
          offsetMs: random.int(-60, 60) * 1000,
        } as const,
      }));
      return [
        ...crowdArrivals(random, reports, pulls),
        ...clockSteps,
        ...pulls.map((startsAtMs) => ({
          actor: RECIPIENT,
          node: RECIPIENT,
          message: { op: "pull", startsAtMs } as const,
        })),
      ];
    },
    handle: (ctx, message) => {
      switch (message.op) {
        case "pull":
          return pull(ctx, message, bug);
        case "clock-step":
          return stepClock(ctx, message);
        case "report":
          return deliverReport(ctx, message, bug);
      }
    },
    invariants: {
      "finished-pull-misses-nothing": (world) => {
        const { storage } = world.node(RECIPIENT);
        for (const [key, owed] of storage.list<Quote>("owed:")) {
          const seen = storage.get<Quote>(`view:${key.slice("owed:".length)}`);
          if (!seen || seen.reportedAtMs < owed.reportedAtMs) {
            return `the recipient ${seen ? `still shows ${describeReport(seen)}` : "never saw"} ${seen ? "instead of " : ""}${describeReport(owed)}`;
          }
        }
        return true;
      },
    },
  };
}
