/** One gateway and aggregator with an honest trader already trading, for a scenario to attack. */
import type { MandateOfflineProof } from "@sibylline-labs/mandate";
import type { ReportOutcome, Submission } from "@open-fuel-finder/aggregator/contract";
import { decodeAccessToken, decodeFuelPricesPage, FUEL_FINDER_V1_3, publishScope } from "@open-fuel-finder/fuel-core";
import * as Result from "effect/Result";
import { makeRequestKey, makeTrader, withMandate, type RequestKey, type Trader } from "./trader.ts";

export interface Secrets {
  readonly SESSION_SIGNING_KEY: string;
  readonly OAUTH_CLIENTS: string;
  readonly MFT_TRADERS: string;
}

/** The running system under attack. The package reaches nothing else, so any host can supply it. */
export interface Stack {
  readonly gateway: (request: Request) => Promise<Response>;
  /** Calls the gateway has made on the aggregator's write binding. */
  readonly aggregatorWrites: () => number;
  /** Straight to the aggregator, as if the gateway had been got past. */
  readonly submitDirect: (
    input: Submission,
  ) => Promise<{ readonly ok: true; readonly value: readonly ReportOutcome[] } | { readonly ok: false }>;
}
export type StartStack = (secrets: Secrets) => Stack;

const GATEWAY = "https://gateway.example";
export const node = (digit: string): string => digit.repeat(64);
/** The honest trader's forecourt, one it holds no mandate for, and a rival's. */
export const OWN = node("a");
export const UNSIGNED = node("b");
export const RIVAL = node("c");
/** The most the honest trader's mandate lets it charge: 200.0p. */
export const CAP = 2000;

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function makeSigningKeyring(): Promise<string> {
  const { privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return `v1:${hex(await crypto.subtle.exportKey("pkcs8", privateKey))}`;
}

export interface Report {
  readonly nodeId: string;
  readonly fuelType: "E10";
  readonly priceTenthsPpl: number;
  readonly reportedAt: string;
  readonly pumpChangedAt: string;
}
/** A report made `minutesAgo` of a pump that changed a minute before. */
export function report(priceTenthsPpl: number, { nodeId = OWN, minutesAgo = 1 } = {}): Report {
  const reportedAtMs = Date.now() - minutesAgo * 60_000;
  return {
    nodeId,
    fuelType: "E10",
    priceTenthsPpl,
    reportedAt: new Date(reportedAtMs).toISOString(),
    pumpChangedAt: new Date(reportedAtMs - 60_000).toISOString(),
  };
}

export const pricesRequest = (reports: readonly unknown[]) =>
  new Request(`${GATEWAY}/v1/mft/prices`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ reports }),
  });

export const toolRequest = (name: string, args: object, headers: Readonly<Record<string, string>> = {}) =>
  new Request(`${GATEWAY}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-11-25",
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });

export interface World extends Stack {
  readonly trader: Trader;
  readonly key: RequestKey;
  /** Covers `OWN` up to `CAP`. */
  readonly mandate: MandateOfflineProof;
  /** An access token for one of `CLIENTS`. */
  readonly tokenFor: (clientId: string) => Promise<string>;
  /** Sends a request with the honest trader's access token. */
  readonly asTrader: (request: Request) => Promise<Response>;
  /** Sends reports as the honest trader does. */
  readonly submit: (...reports: readonly Report[]) => Promise<Response>;
  /** The E10 price published for `OWN`, read back through the v1.3 API, or why it could not be read. */
  readonly published: () => Promise<string>;
}

/** Every API client the gateway knows, by what it may do. */
export const CLIENTS = { trader: "honest-trader", rival: "rival-trader", reader: "price-reader" } as const;
export const WRITE_SCOPE = "fuelfinder.write";
const CLIENT_SCOPES = {
  [CLIENTS.trader]: [WRITE_SCOPE],
  [CLIENTS.rival]: [WRITE_SCOPE],
  [CLIENTS.reader]: [FUEL_FINDER_V1_3.scope],
};
const SECRET = "only-ever-used-in-memory";

/** The same request, sent by whoever holds `token`. */
export function withToken(request: Request, token: string): Request {
  const sent = new Request(request);
  sent.headers.set("authorization", `Bearer ${token}`);
  return sent;
}

/** Describes `OWN` to the aggregator. */
export const forecourtsRequest = () =>
  new Request(`${GATEWAY}/v1/mft/forecourts`, {
    method: "PUT",
    body: JSON.stringify({
      forecourts: [
        {
          nodeId: OWN,
          tradingName: "Honest Fuels Cardiff",
          brand: "Honest",
          postcode: "CF10 1EP",
          latitude: 51.48,
          longitude: -3.18,
          isMotorway: false,
          isSupermarket: false,
          closure: "open",
        },
      ],
    }),
  });

export async function makeWorld(start: StartStack): Promise<World> {
  const trader = await makeTrader(CLIENTS.trader, [OWN, UNSIGNED]);
  const key = await makeRequestKey();
  const secretSha256 = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(SECRET)));
  const stack = start({
    SESSION_SIGNING_KEY: await makeSigningKeyring(),
    OAUTH_CLIENTS: JSON.stringify(
      Object.entries(CLIENT_SCOPES).map(([clientId, scopes]) => ({ clientId, secretSha256, scopes })),
    ),
    MFT_TRADERS: JSON.stringify([trader.enrolment]),
  });
  const mandate = await trader.sign({ scopes: [publishScope(OWN, CAP)], key });

  const tokenFor = async (clientId: string) => {
    const reply = await stack.gateway(
      new Request(`${GATEWAY}${FUEL_FINDER_V1_3.tokenPath}`, {
        method: "POST",
        body: JSON.stringify({ client_id: clientId, client_secret: SECRET }),
      }),
    );
    return Result.getOrThrow(decodeAccessToken(await reply.json()));
  };
  const traderToken = await tokenFor(CLIENTS.trader);
  const asTrader = (request: Request) => stack.gateway(withToken(request, traderToken));

  const registered = await asTrader(await withMandate(forecourtsRequest(), mandate, key));
  if (!registered.ok) throw new Error(`the honest trader could not register: ${await registered.text()}`);

  const published = async () => {
    const bearer = await tokenFor(CLIENTS.reader);
    const page = await stack.gateway(
      new Request(`${GATEWAY}${FUEL_FINDER_V1_3.pricesPath}`, { headers: { authorization: `Bearer ${bearer}` } }),
    );
    if (!page.ok) return `no page (${page.status})`;
    const { records } = Result.getOrThrow(decodeFuelPricesPage(await page.json()));
    const prices = records.find(({ nodeId }) => nodeId === OWN)?.prices ?? [];
    return String(prices.find(({ fuelType }) => fuelType === "E10")?.priceTenthsPpl);
  };
  return {
    ...stack,
    trader,
    key,
    mandate,
    tokenFor,
    asTrader,
    submit: async (...reports) => asTrader(await withMandate(pricesRequest(reports), mandate, key)),
    published,
  };
}
