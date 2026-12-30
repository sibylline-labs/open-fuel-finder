import { expect, test } from "bun:test";
import { generateKeyPairSync, createHash } from "node:crypto";
import { publishScope, UK_SEED_PACK } from "@open-fuel-finder/fuel-core";
import {
  changeRequest,
  enrol,
  makeRequestKey,
  makeTrader,
  node,
  OWN,
  pricesRequest,
  report,
  toolRequest,
  withMandate,
  withToken,
} from "@open-fuel-finder/threat-sim";
import { makeStack } from "./harness.ts";

const ORIGIN = "https://gateway.example";
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const SESSION_SIGNING_KEY = `v1:${privateKey.export({ type: "pkcs8", format: "der" }).toString("hex")}`;
const client = (clientId: string, scopes: readonly string[]) => ({
  clientId,
  secretSha256: createHash("sha256").update(`${clientId}-secret`).digest("hex"),
  scopes,
});
const RECIPIENT = client("recipient", ["fuelfinder.read"]);
const TRADER = client("trader", ["fuelfinder.write"]);
const REGULATOR = client("regulator", ["fuelfinder.read", "fuelfinder.audit"]);
const OPERATOR = client("operator", ["fuelfinder.enrol"]);

const secrets = (clients: readonly object[] = [RECIPIENT, REGULATOR, TRADER, OPERATOR]) => ({
  SESSION_SIGNING_KEY,
  OAUTH_CLIENTS: JSON.stringify(clients),
});
type Stack = ReturnType<typeof makeStack>;

const askToken = (stack: Stack, fields: Record<string, string>) =>
  stack.gateway(
    new Request(`${ORIGIN}/api/v1/oauth/generate_access_token`, { method: "POST", body: new URLSearchParams(fields) }),
  );
async function bearerFor(stack: Stack, clientId: string): Promise<string> {
  const reply = await askToken(stack, { client_id: clientId, client_secret: `${clientId}-secret` });
  return `Bearer ${((await reply.json()) as { data: { access_token: string } }).data.access_token}`;
}
async function operatorOf(stack: Stack) {
  const token = (await bearerFor(stack, "operator")).slice("Bearer ".length);
  return (request: Request) => stack.gateway(withToken(request, token));
}
const readPrices = (stack: Stack, authorization?: string) =>
  stack.gateway(
    new Request(`${ORIGIN}/api/v1/pfs/fuel-prices`, authorization === undefined ? {} : { headers: { authorization } }),
  );

async function refused(reply: Promise<Response>) {
  const { status, headers } = await reply;
  return [status, headers.get("www-authenticate")];
}

// admits: boundary-io: the token crosses two WebCrypto libraries, and each refusal below is a door that no type can close
test("a token opens v1.3 pages only while its client, scope and signature all hold", async () => {
  const stack = makeStack(secrets());
  const issued = await askToken(stack, {
    grant_type: "client_credentials",
    client_id: "recipient",
    client_secret: "recipient-secret",
    scope: "fuelfinder.read",
  });
  const token = (await issued.json()) as { access_token: string; expires_in: number; data: { access_token: string } };
  expect(token).toMatchObject({ token_type: "Bearer", expires_in: 3600, data: { access_token: token.access_token } });
  expect(issued.headers.get("cache-control")).toBe("no-store");

  const bearer = `Bearer ${token.access_token}`;
  const page = await readPrices(stack, bearer);
  expect(page.status).toBe(200);
  expect(page.headers.has("x-next-effective-start")).toBe(true);

  expect(await refused(readPrices(stack))).toEqual([401, "Bearer"]);
  expect(await refused(readPrices(stack, `${bearer.slice(0, -4)}AAAA`))).toEqual([401, "Bearer"]);
  // The same signing key, with the client since removed.
  expect(await refused(readPrices(makeStack(secrets([REGULATOR])), bearer))).toEqual([401, "Bearer"]);
  expect(await refused(readPrices(makeStack(secrets([client("recipient", ["fuelfinder.audit"])])), bearer))).toEqual([
    403,
    null,
  ]);
  // Unset secrets refuse everyone; they never admit anyone.
  expect((await readPrices(makeStack({}), bearer)).status).toBe(503);

  const wrong = { client_id: "recipient", client_secret: "regulator-secret" };
  expect((await askToken(stack, wrong)).status).toBe(401);
  expect((await askToken(stack, { ...wrong, client_id: "nobody" })).status).toBe(401);
  const greedy = { client_id: "recipient", client_secret: "recipient-secret", scope: "fuelfinder.audit" };
  expect((await askToken(stack, greedy)).status).toBe(400);
});

async function postMcp(stack: Stack, body: object, headers: Record<string, string> = {}) {
  const reply = await stack.gateway(
    new Request(`${ORIGIN}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
    }),
  );
  const text = await reply.text();
  return { status: reply.status, body: text === "" ? null : JSON.parse(text) };
}

const TOOLS = [
  "fuel_cma_compliance_report",
  "fuel_detour_savings",
  "fuel_find_cheapest",
  "fuel_motorway_spread",
  "fuel_submit_mft_price",
];

// admits: boundary-io: two generations of the MCP wire format meet one server, and clients of both are in use
test("clients of the current and the older MCP versions reach the same tools", async () => {
  const stack = makeStack(secrets());
  await stack.index.index(UK_SEED_PACK);

  const hello = await postMcp(stack, {
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "old", version: "1" } },
  });
  expect(hello.body.result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} } });
  expect((await postMcp(stack, { method: "notifications/initialized" })).status).toBe(202);

  const current = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  const lists = [
    await postMcp(stack, { id: 2, method: "tools/list" }, { "mcp-protocol-version": "2025-06-18" }),
    await postMcp(
      stack,
      { id: 2, method: "tools/list", params: { _meta: current } },
      { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/list" },
    ),
  ];
  for (const { body } of lists) {
    expect(body.result.tools.map(({ name }: { name: string }) => name).toSorted()).toEqual(TOOLS);
  }

  const call = async (name: string, args: object) =>
    ((await (await stack.gateway(toolRequest(name, args))).json()) as { result: Record<string, any> }).result;
  const cheapest = await call("fuel_find_cheapest", { near: "CF10", fuel: "E10" });
  expect(cheapest["structuredContent"].stations[0].tradingName).toContain("Cardiff");
  const journey = await call("fuel_detour_savings", { from: "CF10", to: "CF23", fuel: "E10", mpg: 45 });
  expect(journey["structuredContent"].fill.economy).toEqual({ unit: "mpg", tenths: 450 });
  const spread = await call("fuel_motorway_spread", { fuel: "E10", region: "wales" });
  expect(spread["structuredContent"].regions).toHaveLength(1);
  const nowhere = await call("fuel_find_cheapest", { near: "ZZ99", fuel: "E10" });
  expect(nowhere["isError"]).toBe(true);
  expect(JSON.parse(nowhere["content"][0].text)).toMatchObject({ code: "not_found", status: 404 });

  // A web page may not drive the server from its visitor's browser.
  const fromPage = await postMcp(stack, { id: 3, method: "initialize" }, { origin: "https://elsewhere.example" });
  expect(fromPage.status).toBe(403);
});

// admits: integration: a late price travels from a signed report to the regulator, and to nobody else
test("late reports are listed for the regulator alone", async () => {
  const trader = await makeTrader(TRADER.clientId, [OWN, node("b")]);
  const key = await makeRequestKey();
  const stack = makeStack(secrets());
  await enrol(trader, await operatorOf(stack));
  const mandate = await trader.sign({ scopes: [publishScope(OWN, 2000)], key });
  const token = (await bearerFor(stack, "trader")).slice("Bearer ".length);
  const registration = new Request(`${ORIGIN}/v1/mft/forecourts`, {
    method: "PUT",
    body: JSON.stringify({
      forecourts: [{ ...UK_SEED_PACK[0], nodeId: OWN, prices: undefined, closure: "open" }],
    }),
  });
  expect((await stack.gateway(withToken(await withMandate(registration, mandate, key), token))).status).toBe(200);

  const late = async (headers: Record<string, string> = {}) =>
    ((await (await stack.gateway(toolRequest("fuel_cma_compliance_report", {}, headers))).json()) as {
      result: Record<string, any>;
    }).result;
  const regulator = await bearerFor(stack, "regulator");
  expect((await late({ authorization: regulator }))["structuredContent"]).toEqual({ breaches: [], nextAfterSeq: null });

  const anonymous = await late();
  expect(JSON.parse(anonymous["content"][0].text)).toMatchObject({ status: 401, help: expect.stringContaining("audit") });
  const recipient = await late({ authorization: await bearerFor(stack, "recipient") });
  expect(JSON.parse(recipient["content"][0].text)).toMatchObject({ status: 403, code: "scope_denied" });

  // The change is timed from registration, so only a clock moved on makes a report late.
  const realNow = Date.now;
  Date.now = () => realNow() + 45 * 60_000;
  try {
    const slow = report(1427, { minutesAgo: 44 });
    const reply = await stack.gateway(withToken(await withMandate(pricesRequest([slow]), mandate, key), token));
    expect(((await reply.json()) as { outcomes: object[] }).outcomes).toEqual([
      { outcome: "published", lateMinutes: expect.any(Number) },
    ]);
    const { breaches } = (await late({ authorization: regulator }))["structuredContent"];
    expect(breaches).toHaveLength(1);
    expect(breaches[0]).toMatchObject({ nodeId: OWN, priceTenthsPpl: 1427 });
  } finally {
    Date.now = realNow;
  }
});

// admits: integration: a national register passes through the operator's route, the store's SQL and a trader's own request
test("8,300 forecourts can be enrolled, and the last of them trades", async () => {
  const stack = makeStack(secrets());
  const sites = Array.from({ length: 8_300 }, (_, index) => index.toString(16).padStart(64, "0"));
  const trader = await makeTrader(TRADER.clientId, [OWN]);
  const asOperator = await operatorOf(stack);
  await enrol(trader, asOperator);
  let held = 0;
  for (let start = 0; start < sites.length; start += 500) {
    const reply = await asOperator(changeRequest(trader, { add: sites.slice(start, start + 500) }));
    held = ((await reply.json()) as { forecourts: number }).forecourts;
  }
  expect(held).toBe(sites.length + 1);

  const last = sites.at(-1)!;
  const key = await makeRequestKey();
  const mandate = await trader.sign({ scopes: [publishScope(last, 2000)], key });
  const token = (await bearerFor(stack, "trader")).slice("Bearer ".length);
  const registration = new Request(`${ORIGIN}/v1/mft/forecourts`, {
    method: "PUT",
    body: JSON.stringify({ forecourts: [{ ...UK_SEED_PACK[0], nodeId: last, prices: undefined, closure: "open" }] }),
  });
  const reply = await stack.gateway(withToken(await withMandate(registration, mandate, key), token));
  expect(((await reply.json()) as { outcomes: object[] }).outcomes).toEqual([{ outcome: "saved" }]);
});
