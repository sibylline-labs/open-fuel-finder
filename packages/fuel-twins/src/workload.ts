/** The traders every suite simulates, and an independent account of what they sent. */
import {
  makeMemoryDoStorage,
  type DoStorage,
  type DstCommand,
  type DstContext,
  type DstRandom,
  type DstSuspend,
} from "@sibylline-labs/hera/testing/dst";
import type { PriceReport } from "@open-fuel-finder/aggregator/rules";
import type { FuelGrade } from "@open-fuel-finder/fuel-core";
import { registerForecourts, submitReport, type TwinBug, type TwinOutcome } from "./registry-twin.ts";

/** Where the simulator's virtual clock starts. */
export const EPOCH_MS = 1_760_000_000_000;
const MINUTE_MS = 60_000;

/** Eight forecourts under v1.3 `node_id`s, in registration order. */
export const FORECOURTS: readonly string[] = Array.from({ length: 8 }, (_, i) => (i + 1).toString(16).padStart(64, "0"));

export interface ReportMessage {
  readonly op: "report";
  readonly report: PriceReport;
  /** Virtual time the trader's system gets it to the registry. */
  readonly arrivesAtMs: number;
}

/** The registry's wall clock jumps. The simulator's own skew lands as a delivery starts, before any report arrives. */
export interface ClockStepMessage {
  readonly op: "clock-step";
  readonly atMs: number;
  readonly offsetMs: number;
}

export interface WorkloadShape {
  readonly forecourts: number;
  readonly grades: readonly FuelGrade[];
  readonly changes: number;
  /** Chance that a change is reported past the 30-minute limit. */
  readonly lateRate: number;
  /** Chance that an on-time price is sent again, as it was or newly dated, over 30 minutes after its pump changed. */
  readonly resendRate: number;
  /** Chance that a price carries a slipped digit. */
  readonly slipRate: number;
}

/**
 * Pump changes over an hour, each at its own second, so no two reports of a grade share a report time.
 * Lags stay clear of the 30-minute line by more than the simulator's clock skew can move them.
 */
export function generateReports(random: DstRandom, shape: WorkloadShape): DstCommand<ReportMessage>[] {
  const commands: DstCommand<ReportMessage>[] = [];
  for (let i = 0; i < shape.changes; i++) {
    const nodeId = FORECOURTS[random.int(0, shape.forecourts - 1)]!;
    const pumpChangedAtMs = EPOCH_MS + random.int(0, 59) * MINUTE_MS + i * 1000;
    const reportedAtMs = pumpChangedAtMs + 500;
    const price = random.int(1299, 1899);
    const report: PriceReport = {
      nodeId,
      fuelType: random.pick(shape.grades),
      priceTenthsPpl: random.chance(shape.slipRate) ? random.pick([price * 10, Math.floor(price / 10)]) : price,
      reportedAtMs,
      pumpChangedAtMs,
    };
    const send = (sent: PriceReport, lagMs: number) =>
      commands.push({
        actor: `trader-${nodeId.slice(-2)}`,
        message: { op: "report", report: sent, arrivesAtMs: pumpChangedAtMs + lagMs },
      });
    const isLate = random.chance(shape.lateRate);
    send(report, (isLate ? random.int(35, 90) : random.int(1, 25)) * MINUTE_MS);
    if (!isLate && random.chance(shape.resendRate)) {
      const lagMs = random.int(35, 90) * MINUTE_MS;
      const redated = { ...report, reportedAtMs: pumpChangedAtMs + lagMs - 250 };
      send(random.chance(0.5) ? report : redated, lagMs);
    }
  }
  return commands;
}

/** Moves half the arrivals to within moments of the next instant in `instants`, where they collide. */
export function crowdArrivals(
  random: DstRandom,
  commands: readonly DstCommand<ReportMessage>[],
  instants: readonly number[],
): DstCommand<ReportMessage>[] {
  return commands.map((command) => {
    const { arrivesAtMs } = command.message;
    const next = instants.find((instant) => instant >= arrivesAtMs);
    return next === undefined || random.chance(0.5)
      ? command
      : { ...command, message: { ...command.message, arrivesAtMs: next + random.int(-20, 60) } };
  });
}

/** A node's storage; the registry's opens with its forecourts already registered. */
export function makeNodeStorage(node: string): DoStorage {
  const storage = makeMemoryDoStorage();
  if (node === "main") registerForecourts(storage, FORECOURTS, EPOCH_MS);
  return storage;
}

export interface Witnessed {
  readonly report: PriceReport;
  readonly receivedAtMs: number;
}

/** Waits for the report's arrival, notes it on the `witness` node, then hands it to the registry. */
export function* deliverReport(
  ctx: DstContext<undefined>,
  message: ReportMessage,
  bug: TwinBug | undefined,
): Generator<DstSuspend, TwinOutcome, unknown> {
  const waitMs = message.arrivesAtMs - ctx.now();
  if (waitMs > 0) yield waitMs;
  const registryNow = () => ctx.now() + (ctx.storage.get<number>("clock-offset") ?? 0);
  const witness = ctx.peer("witness").storage;
  const count = witness.get<number>("count") ?? 0;
  witness.put("count", count + 1);
  witness.put(`seen:${String(count).padStart(4, "0")}`, {
    report: message.report,
    receivedAtMs: registryNow(),
  } satisfies Witnessed);
  const outcome = yield* submitReport(ctx.storage, message.report, registryNow, bug);
  // Room for a crash between the commit and the reply.
  yield;
  return outcome;
}

const isPlausible = ({ priceTenthsPpl }: PriceReport) => priceTenthsPpl >= 500 && priceTenthsPpl <= 5000;

/** The first arrival of each distinct report the registry should have accepted, in arrival order. */
export function acceptedArrivals(witness: DoStorage): readonly Witnessed[] {
  const first = new Map<string, Witnessed>();
  for (const [, seen] of witness.list<Witnessed>("seen:")) {
    const key = reportId(seen.report);
    if (isPlausible(seen.report) && !first.has(key)) first.set(key, seen);
  }
  return [...first.values()];
}

export function* stepClock(
  ctx: DstContext<undefined>,
  message: ClockStepMessage,
): Generator<DstSuspend, { readonly offsetMs: number }, unknown> {
  const waitMs = message.atMs - ctx.now();
  if (waitMs > 0) yield waitMs;
  ctx.storage.put("clock-offset", message.offsetMs);
  return { offsetMs: message.offsetMs };
}

export const reportId = ({ nodeId, fuelType, reportedAtMs }: PriceReport) => `${nodeId}|${fuelType}|${reportedAtMs}`;

/** A report as a person reads it in a counterexample. */
export const describeReport = (report: PriceReport) =>
  `${report.fuelType} at forecourt ${report.nodeId.slice(-2)}, ${report.priceTenthsPpl} tenths, reported +${Math.floor((report.reportedAtMs - EPOCH_MS) / MINUTE_MS)} min`;
