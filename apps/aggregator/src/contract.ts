/** What the registry accepts and answers over its bindings. */
import * as Schema from "effect/Schema";
import type { HeraRpcResult } from "@sibylline-labs/hera";
import { HeraSchema } from "@sibylline-labs/hera/core";
import { isStatutoryNodeId, type FuelGrade, type PfsPriceRecord, type TenthsPpl } from "@open-fuel-finder/fuel-core";
import { PAGE_SIZE, type RefusalCode } from "./rules.ts";

export const SERVICE = "open-fuel-finder-aggregator";

/** Most forecourts or price reports in one call. */
export const MAX_ITEMS = 500;
/** Past any page the national register could fill, and small enough to bound the scan. */
export const MAX_BATCH_NUMBER = 1_000;
/** Most historical receipt rows deleted in one retention pruning call. */
export const MAX_PRUNE_LIMIT = 5_000;
/** Default batch size for retention pruning when `limit` is omitted. */
export const DEFAULT_PRUNE_LIMIT = 1_000;

export const Fuel = Schema.Literals(["E10", "E5", "B7_STANDARD", "B7_PREMIUM", "B10", "HVO"]);
const text = (max: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max));
const between = (minimum: number, maximum: number) =>
  Schema.Finite.check(Schema.isBetween({ minimum, maximum }));
const NodeId = Schema.String.check(
  Schema.makeFilter(isStatutoryNodeId, { expected: "a lower-case hex SHA-256 node_id" }),
);
/** Any instant a JavaScript date can print. */
const EpochMs = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 8_640_000_000_000_000 }));

/*
 * `Registration` and `Submission` are closed at each level, so a key nobody declared is refused and never
 * dropped. The gateway's public schemas are built from the open ones, which can describe themselves.
 */

/** A trader's authority over one forecourt, already verified by the gateway. */
const VerifiedMandate = HeraSchema.closedStruct({
  mandateId: text(128),
  nodeId: NodeId,
  maxPplTenths: Schema.Int,
});
const Mandates = Schema.Array(VerifiedMandate).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_ITEMS));

export const ForecourtDetails = Schema.Struct({
  nodeId: NodeId,
  tradingName: text(200),
  brand: text(100),
  postcode: text(10),
  latitude: between(49.8, 61),
  longitude: between(-8.7, 2),
  isMotorway: Schema.Boolean,
  isSupermarket: Schema.Boolean,
  closure: Schema.Literals(["open", "temporary", "permanent"]),
});
export type ForecourtDetails = typeof ForecourtDetails.Type;

const listOf = <S extends Schema.Top>(item: S) => Schema.Array(item).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_ITEMS));
export const ForecourtList = listOf(ForecourtDetails);

export const Registration = HeraSchema.closedStruct({
  mandates: Mandates,
  forecourts: listOf(HeraSchema.closedStruct(ForecourtDetails.fields)),
});
export type Registration = typeof Registration.Type;

/** A price or time the rules refuse still decodes: it earns its own answer, not a refused batch. */
const PriceReport = HeraSchema.closedStruct({
  nodeId: NodeId,
  fuelType: Fuel,
  priceTenthsPpl: Schema.Int,
  reportedAtMs: EpochMs,
  pumpChangedAtMs: EpochMs,
});
export const Submission = HeraSchema.closedStruct({
  mandates: Mandates,
  reports: Schema.Array(PriceReport).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_ITEMS)),
});
export type Submission = typeof Submission.Type;

export const PageRequest = Schema.Struct({
  batch: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_BATCH_NUMBER })),
  /** Set for an incremental pull, null for the full baseline. */
  effectiveStartMs: Schema.NullOr(EpochMs),
});
export type PageRequest = typeof PageRequest.Type;

export const BreachQuery = Schema.Struct({
  /** The last `seq` already read; 0 for the start. */
  afterSeq: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: PAGE_SIZE })),
});
export type BreachQuery = typeof BreachQuery.Type;

const RetentionDays = Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 36_500 })));

/** Configurable retention policy; `null` keeps rows indefinitely (default). */
export const RetentionPolicy = Schema.Struct({
  /** Days to retain on-time historical price receipts; `null` keeps all. */
  receiptRetentionDays: RetentionDays,
  /** Days to retain late-report (CMA breach) receipts; `null` keeps all. */
  breachRetentionDays: RetentionDays,
  /** Max rows deleted per call (default 1,000, max 5,000). */
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_PRUNE_LIMIT }))),
  /** Count eligible rows without deleting when true. */
  dryRun: Schema.optionalKey(Schema.Boolean),
});
export type RetentionPolicy = typeof RetentionPolicy.Type;

export interface RetentionOutcome {
  readonly prunedReceipts: number;
  readonly prunedBreaches: number;
  readonly remainingReceipts: number;
  readonly remainingBreaches: number;
  readonly cutoffReceiptIso: string | null;
  readonly cutoffBreachIso: string | null;
  readonly dryRun: boolean;
}

/** One answer per item sent, in the order sent. */
export type ReportOutcome =
  | { readonly outcome: "published" | "superseded"; readonly lateMinutes: number | null }
  | { readonly outcome: "duplicate" }
  | { readonly outcome: "refused"; readonly code: RefusalCode };
export type RegistrationOutcome =
  | { readonly outcome: "saved" | "unchanged" }
  | { readonly outcome: "refused"; readonly code: "outside-mandate" };

export interface Page<A> {
  readonly records: readonly A[];
  /** Start the next incremental pull here, from the first page of this one. */
  readonly nextStartMs: number;
}

/** One report that reached the registry more than 30 minutes after its pump changed. */
export interface SlaBreach {
  readonly seq: number;
  readonly nodeId: string;
  readonly tradingName: string;
  readonly fuelType: FuelGrade;
  readonly priceTenthsPpl: TenthsPpl;
  readonly pumpChangedAtIso: string;
  readonly reportedAtIso: string;
  readonly receivedAtIso: string;
  readonly lateMinutes: number;
  readonly mandateId: string;
}
export interface BreachPage {
  readonly breaches: readonly SlaBreach[];
  /** Pass as `afterSeq` to continue; null at the end. */
  readonly nextAfterSeq: number | null;
}

/** The RPC surface of the registry object. */
export interface Registry {
  register(input: Registration): Promise<HeraRpcResult<readonly RegistrationOutcome[]>>;
  submit(input: Submission): Promise<HeraRpcResult<readonly ReportOutcome[]>>;
  stations(page: PageRequest): Promise<HeraRpcResult<Page<ForecourtDetails>>>;
  prices(page: PageRequest): Promise<HeraRpcResult<Page<PfsPriceRecord>>>;
  breaches(query: BreachQuery): Promise<HeraRpcResult<BreachPage>>;
  prune(policy: RetentionPolicy): Promise<HeraRpcResult<RetentionOutcome>>;
}
