/** Traders with software passkeys, who sign mandates and requests exactly as a real one would. */
import {
  attenuateOfflineProof,
  generateUlid,
  signHttpRequest,
  type AttenuateOfflineTerms,
  type MandateOfflineProof,
  type P256PublicJwk,
} from "@sibylline-labs/mandate";
import { createSoftAuthenticator, type SignAssertionOverrides } from "@sibylline-labs/mandate/testing";
import { FUEL_MANDATES } from "@open-fuel-finder/fuel-core";

const RP_ID = "traders.example";
const ORIGIN = `https://${RP_ID}`;

/** A key that signs requests, held by a till or an agent. */
export interface RequestKey {
  readonly privateKey: CryptoKey;
  readonly jwk: P256PublicJwk;
}

export async function makeRequestKey(): Promise<RequestKey> {
  const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const { x, y } = await crypto.subtle.exportKey("jwk", publicKey);
  if (x === undefined || y === undefined) throw new Error("the runtime exported no public key");
  return { privateKey, jwk: { kty: "EC", crv: "P-256", x, y } };
}

export interface MandateTerms {
  readonly scopes: readonly string[];
  readonly key: RequestKey;
  /** Seconds from now, an hour by default. */
  readonly expiresIn?: number;
  /** 1000 by default. */
  readonly maxUses?: number;
  readonly passkey?: SignAssertionOverrides;
}

export interface Trader {
  /** What an operator sends to enrol the trader, and the forecourts it then gives it. */
  readonly enrolment: object;
  readonly nodeIds: readonly string[];
  readonly publicKey: P256PublicJwk;
  readonly memberId: string;
  readonly sign: (terms: MandateTerms) => Promise<MandateOfflineProof>;
}

/** A trader with a new passkey, whose tokens go to `clientId`. One given another's `memberId` is an impostor. */
export async function makeTrader(
  clientId: string,
  nodeIds: readonly string[],
  memberId: string = generateUlid(),
): Promise<Trader> {
  const passkey = await createSoftAuthenticator({ rpId: RP_ID, origin: ORIGIN });
  const { x, y } = passkey.publicKeyJwk;
  return {
    enrolment: { clientId, publicKey: { x, y }, rpId: RP_ID, origin: ORIGIN },
    nodeIds,
    publicKey: passkey.publicKeyJwk,
    memberId,
    sign: ({ scopes, key, expiresIn = 3600, maxUses = 1000, passkey: overrides }) => {
      const now = Math.floor(Date.now() / 1000);
      return passkey.signRootProof(
        {
          request_id: generateUlid(),
          iat: now - 7200,
          exp: now + expiresIn,
          max_depth: 2,
          max_uses: maxUses,
          scopes,
          principal: { _tag: "member", member_id: memberId },
          cnf: { jwk: key.jwk },
        },
        overrides,
      );
    },
  };
}

/** Hands part of a mandate on to another key. */
export async function delegate(
  proof: MandateOfflineProof,
  holder: RequestKey,
  terms: AttenuateOfflineTerms,
): Promise<MandateOfflineProof> {
  const result = await attenuateOfflineProof(proof, holder.privateKey, terms, { registry: FUEL_MANDATES });
  if (!result.ok) throw new Error(`could not delegate: ${result.code}`);
  return result.proof;
}

/** Signs `request` with a mandate and the key it names. `iat` dates the signature. */
export async function withMandate(
  request: Request,
  proof: MandateOfflineProof,
  key: RequestKey,
  iat?: number,
): Promise<Request> {
  const { headers } = await signHttpRequest(request, proof, key.privateKey, iat === undefined ? {} : { iat });
  const signed = new Request(request);
  for (const [name, value] of Object.entries(headers)) signed.headers.set(name, value);
  return signed;
}
