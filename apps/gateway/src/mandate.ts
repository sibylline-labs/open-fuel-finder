/** Checks that a trader sent a request, and signed for exactly what it does. */
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { HttpRpcRequest, Minted } from "@sibylline-labs/hera";
import { HeraError } from "@sibylline-labs/hera/core";
import { verifier } from "@sibylline-labs/hera/v1";
import {
  coveringScope,
  decodeProofHeader,
  decodeRegisteredScope,
  DEFAULT_MAX_PROOF_HEADER_BYTES,
  MANDATE_PROOF_HEADER,
  verifyHttpRequest,
} from "@sibylline-labs/mandate";
import { FUEL_MANDATES, publishScope } from "@open-fuel-finder/fuel-core";
import { readTraders, WRITE_SCOPE } from "./enrolment.ts";
import type { GatewayEnv } from "./env.ts";
import { verifyAccess } from "./oauth.ts";

/** @pragma:obj srn:obj:fuel/mandate#presented (entry) */
export type PresentedTraderMandate = HttpRpcRequest;

/** @pragma:obj srn:obj:fuel/mandate#verified (minted: open-fuel-finder-gateway) */
export interface VerifiedTraderMandate {
  readonly mandateId: string;
  readonly nodeId: string;
  readonly maxPplTenths: number;
}
export type VerifiedMandates = Minted<readonly VerifiedTraderMandate[], "verified">;

/** What a request does at one forecourt: publish a price there, or describe it at the lowest price. */
export interface AuthorityNeed {
  readonly nodeId: string;
  readonly priceTenthsPpl: number;
}

/** `reason` is one of Mandate's own error codes, or one of the gateway's below. */
export class MandateRefusedError extends HeraError.define("MandateRefusedError", {
  code: "forbidden",
  status: 403,
  publicMessage: "No valid trader mandate covers this request",
  fields: { reason: Schema.String },
}) {}
const refuse = (reason: string) => new MandateRefusedError({ reason });

const decodeSigner = Schema.decodeUnknownResult(
  Schema.Struct({
    root: Schema.Struct({ public_key_jwk: Schema.Struct({ x: Schema.String, y: Schema.String }) }),
  }),
);

/**
 * Answers one mandate per forecourt and cap the request relies on, or refuses the whole request.
 *
 * Both an access token and a mandate are needed, and they must belong to one trader. Mandate proves
 * that some passkey signed the chain and that the chain's last key signed this request. Whose
 * passkey it is, and which forecourts it may speak for, is known only from `MFT_TRADERS`, so a
 * proof is looked up there before it is believed.
 */
export const verifyMandate = verifier(
  {
    name: "verify-mandate",
    from: ["srn:obj:fuel/mandate#presented"],
    to: "srn:obj:fuel/mandate#verified",
    anchor: {
      allOf: [
        { srn: "srn:secret:open-fuel-finder-gateway/SESSION_SIGNING_KEY" },
        { srn: "srn:secret:open-fuel-finder-gateway/MFT_TRADERS" },
      ],
    },
  },
  (env: GatewayEnv, presented: PresentedTraderMandate, needs: readonly AuthorityNeed[]) =>
    Effect.gen(function* () {
      const headers = new Headers(presented.headers.map(([name, value]): [string, string] => [name, value]));
      const access = yield* verifyAccess(env, headers.get("authorization"), WRITE_SCOPE);
      const header = headers.get(MANDATE_PROOF_HEADER);
      if (header === null) return yield* refuse("missing_proof");
      const proof = decodeProofHeader(header, DEFAULT_MAX_PROOF_HEADER_BYTES);
      const signer = decodeSigner(proof);
      if (Result.isFailure(signer)) return yield* refuse("invalid_format");
      const { x, y } = signer.success.root.public_key_jwk;
      const trader = (yield* readTraders(env)).find(({ publicKey }) => publicKey.x === x && publicKey.y === y);
      if (trader === undefined) return yield* refuse("unknown_trader");
      if (trader.clientId !== access.clientId) return yield* refuse("token_of_another_client");

      const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
      const verified = yield* Effect.promise(() =>
        verifyHttpRequest(
          { method: presented.method, url: presented.url, headers, body: presented.body },
          {
            proof,
            registry: FUEL_MANDATES,
            expectedRpId: trader.rpId,
            expectedWebAuthnOrigin: trader.origin,
            requireBodyHash: true,
            // Cover is decided per report below: one path serves many forecourts.
            scopeMapper: () => null,
            now,
          },
        ),
      );
      if (!verified.ok) return yield* refuse(verified.code);
      if (verified.root.principal.member_id !== trader.memberId) return yield* refuse("unknown_trader");

      const granted = new Map<string, VerifiedTraderMandate>();
      for (const { nodeId, priceTenthsPpl } of needs) {
        if (!trader.nodeIds.includes(nodeId)) return yield* refuse("forecourt_not_enrolled");
        const cover = coveringScope(verified.leaf.scopes, publishScope(nodeId, priceTenthsPpl), {
          registry: FUEL_MANDATES,
        });
        const cap = decodeRegisteredScope(cover, FUEL_MANDATES)?.params.get("max_ppl_tenths");
        if (cover === null || cap === undefined) return yield* refuse("not_covered");
        granted.set(cover, { mandateId: verified.chainDigest, nodeId, maxPplTenths: Number(cap) });
      }
      return [...granted.values()];
    }),
);
