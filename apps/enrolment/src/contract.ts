/** What the trader register accepts and answers over its bindings. */
import * as Schema from "effect/Schema";
import type { HeraRpcResult } from "@sibylline-labs/hera";
import { MANDATE_MAX_DEPTH, MANDATE_MAX_USES } from "@sibylline-labs/mandate";
import { ForecourtDetails, MAX_ITEMS } from "@open-fuel-finder/aggregator/contract";

export const SERVICE = "open-fuel-finder-enrolment";

const text = (max: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max));
/** One half of a P-256 public key: 32 bytes as unpadded base64url. */
const Coordinate = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/));
const PublicKey = Schema.Struct({ x: Coordinate, y: Coordinate });
const Digest = Coordinate;
const EpochSeconds = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }));
const NodeIds = Schema.Array(ForecourtDetails.fields.nodeId).check(Schema.isMaxLength(MAX_ITEMS));

/** The `member_id` a trader signs its mandates as, in the form Mandate accepts. */
export const MemberId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_:.-]{1,128}$/));

/** What an operator says about a trader, apart from its forecourts. */
export const TraderDetails = Schema.Struct({
  /** The API client the trader's access tokens are issued to. */
  clientId: text(128),
  /** The passkey that signs its mandates. */
  publicKey: PublicKey,
  /** Where the passkey was created: a signature made for any other site is refused. */
  rpId: text(253),
  origin: text(300),
});
export type TraderDetails = typeof TraderDetails.Type;

export const Trader = Schema.Struct({ memberId: MemberId, ...TraderDetails.fields });
export type Trader = typeof Trader.Type;

export const ForecourtChange = Schema.Struct({ add: NodeIds, remove: NodeIds }).check(
  Schema.makeFilter(
    ({ add, remove }: { readonly add: readonly string[]; readonly remove: readonly string[] }) => {
      const added = new Set(add);
      return add.length + remove.length > 0 && !remove.some((nodeId) => added.has(nodeId));
    },
    { expected: "at least one forecourt, and none both added and removed" },
  ),
);
export type ForecourtChange = typeof ForecourtChange.Type;

export const ForecourtChangeFor = Schema.Struct({ memberId: MemberId, change: ForecourtChange });
export type ForecourtChangeFor = typeof ForecourtChangeFor.Type;

/** One request whose signatures the gateway has checked, asking to be let through once. */
export const Admission = Schema.Struct({
  /** The trader as `find` answered it: one changed since is refused. */
  trader: Trader,
  /** The forecourts the request touches. */
  nodeIds: NodeIds.check(Schema.isMinLength(1)),
  /** The signature's own id, and when the gateway stops accepting that signature. */
  jti: text(128),
  staleAt: EpochSeconds,
  /** The mandate signed with the passkey, then each one delegated from it. A use is charged to all of them. */
  mandates: Schema.Array(
    Schema.Struct({
      digest: Digest,
      maxUses: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MANDATE_MAX_USES })),
      expiresAt: EpochSeconds,
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(MANDATE_MAX_DEPTH + 1)),
});
export type Admission = typeof Admission.Type;

/** Why a request was not let through. The last two are Mandate's own codes. */
export type AdmissionRefusal = "unknown_trader" | "forecourt_not_enrolled" | "pop_replayed" | "exhausted";
export type AdmissionOutcome =
  | { readonly outcome: "admitted" }
  | { readonly outcome: "refused"; readonly reason: AdmissionRefusal };

export interface EnrolmentOutcome {
  readonly outcome: "enrolled" | "changed" | "unchanged";
}
export interface ForecourtCount {
  /** How many forecourts the trader now has. */
  readonly forecourts: number;
}
export interface RemovalOutcome {
  readonly outcome: "removed";
}

/** What the gateway needs to check one trader's request. */
export interface AdmissionDoor {
  find(publicKey: Trader["publicKey"]): Promise<HeraRpcResult<Trader | null>>;
  admit(request: Admission): Promise<HeraRpcResult<AdmissionOutcome>>;
}
/** What an operator may do. The caller must have checked who is asking. */
export interface OperatorDoor {
  enrol(trader: Trader): Promise<HeraRpcResult<EnrolmentOutcome>>;
  changeForecourts(input: ForecourtChangeFor): Promise<HeraRpcResult<ForecourtCount>>;
  remove(memberId: string): Promise<HeraRpcResult<RemovalOutcome>>;
}

export const FindInput = PublicKey;
