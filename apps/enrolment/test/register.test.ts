import "@sibylline-labs/hera/testing/bun-preload";
import { expect, test } from "bun:test";
import type { Admission, Trader } from "../src/contract.ts";

// Loaded after the preload has registered its `cloudflare:workers` stub.
const { makeTestDurableObjectState } = await import("@sibylline-labs/hera/testing/durable-object");
const { TraderRegister } = await import("../src/register.ts");

const HOUR = 3600;
const START = 1_800_000_000;
const nodeId = "a".repeat(64);
const digest = (digit: string) => digit.repeat(43);
const trader: Trader = {
  memberId: "member",
  clientId: "client",
  publicKey: { x: digest("x"), y: digest("y") },
  rpId: "traders.example",
  origin: "https://traders.example",
};
const request = (jti: string, mandate: string, expiresAt: number, at: number): Admission => ({
  trader,
  nodeIds: [nodeId],
  jti,
  staleAt: at + 90,
  mandates: [{ digest: digest(mandate), maxUses: 1, expiresAt }],
});

// admits: algorithmic: forgetting too early gives a use back, and never forgetting fills the object; neither shows in a reply
test("a use and a request are forgotten only once they could no longer be accepted", async () => {
  const harness = makeTestDurableObjectState({ idName: "uk", initialTimeMs: START * 1000 });
  const register = new TraderRegister(harness.state, {});
  const count = (table: string) =>
    Number((harness.sqliteDb.prepare(`SELECT COUNT(*) AS held FROM ${table}`).get() as { held: number }).held);
  await register.enrol(trader);
  await register.changeForecourts({ memberId: trader.memberId, change: { add: [nodeId], remove: [] } });

  const dayLong = START + 24 * HOUR;
  expect(await register.admit(request("first", "a", dayLong, START))).toMatchObject({ value: { outcome: "admitted" } });

  const nearEnd = dayLong - 1;
  harness.setClock(nearEnd * 1000);
  expect(await register.admit(request("second", "b", dayLong * 2, nearEnd))).toMatchObject({
    value: { outcome: "admitted" },
  });
  expect([count("seen"), count("uses")]).toEqual([1, 2]);
  expect(await register.admit(request("third", "a", dayLong, nearEnd))).toMatchObject({
    value: { outcome: "refused", reason: "exhausted" },
  });

  const later = dayLong + 2 * HOUR;
  harness.setClock(later * 1000);
  await register.admit(request("fourth", "c", dayLong * 2, later));
  expect([count("seen"), count("uses")]).toEqual([1, 2]);
});

// admits: integration: the gateway checks signatures between looking a trader up and spending a use, and an operator may act then
test("a trader changed or removed since it was looked up is not let through", async () => {
  const harness = makeTestDurableObjectState({ idName: "uk", initialTimeMs: START * 1000 });
  const register = new TraderRegister(harness.state, {});
  const change = { memberId: trader.memberId, change: { add: [nodeId], remove: [] } };
  const refusal = { value: { outcome: "refused", reason: "unknown_trader" } };
  await register.enrol(trader);
  await register.changeForecourts(change);
  expect(await register.find(trader.publicKey)).toMatchObject({ value: trader });

  await register.enrol({ ...trader, clientId: "another-client" });
  expect(await register.admit(request("first", "a", START + HOUR, START))).toMatchObject(refusal);
  await register.enrol(trader);
  await register.remove(trader.memberId);
  expect(await register.admit(request("first", "a", START + HOUR, START))).toMatchObject(refusal);
  await register.enrol(trader);
  expect(await register.admit(request("first", "a", START + HOUR, START))).toMatchObject({
    value: { outcome: "refused", reason: "forecourt_not_enrolled" },
  });
  await register.changeForecourts(change);
  expect(await register.admit(request("first", "a", START + HOUR, START))).toMatchObject({
    value: { outcome: "admitted" },
  });
});
