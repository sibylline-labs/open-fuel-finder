import "@sibylline-labs/hera/testing/bun-preload";
import { describe, expect, test } from "bun:test";
import * as Result from "effect/Result";
import { afterPage, decodeFuelPricesPage, decodeStationsPage, FUEL_FINDER_V1_3 } from "@open-fuel-finder/fuel-core";
import type { ForecourtDetails, RetentionPolicy, Submission } from "../src/contract.ts";
import { NEXT_START_HEADER } from "../src/routes.ts";

// Loaded after the preload has registered its `cloudflare:workers` stub.
const { HeraTest } = await import("@sibylline-labs/hera/testing/durable-object");
const { AggregatorEntrypoint, AuditEntrypoint, ForecourtRegistry, SnapshotEntrypoint } = await import("../src/index.ts");

const START = Date.parse("2026-12-29T09:00:00Z");
const MINUTE = 60_000;
const at = (minutes: number) => START + minutes * MINUTE;
const node = (n: number) => n.toString(16).padStart(64, "0");

const mandate = (nodeId: string, maxPplTenths = 5000) => ({ mandateId: `mandate-${nodeId.slice(-4)}`, nodeId, maxPplTenths });

type Report = Submission["reports"][number];

function makeWorker() {
  const harness = HeraTest.makeTestDurableObjectState({ idName: "uk" });
  harness.setClock(START);
  const registry = new ForecourtRegistry(harness.state, {});
  const namespace = { jurisdiction: () => namespace, getByName: () => registry };
  const ctx = { exports: { ForecourtRegistry: namespace } } as unknown as ExecutionContext;
  const trader = new AggregatorEntrypoint(ctx, {});
  const snapshot = new SnapshotEntrypoint(ctx, {});
  const audit = new AuditEntrypoint(ctx, {});
  return {
    registry,
    setClock: harness.setClock,
    async register(...sites: readonly Partial<ForecourtDetails>[]) {
      const forecourts = sites.map((site, i): ForecourtDetails => ({
        nodeId: node(i + 1),
        tradingName: `Forecourt ${i + 1}`,
        brand: "Test",
        postcode: "CF10 1EP",
        latitude: 51.48,
        longitude: -3.18,
        isMotorway: false,
        isSupermarket: false,
        closure: "open",
        ...site,
      }));
      const reply = await trader.register({ mandates: forecourts.map(({ nodeId }) => mandate(nodeId)), forecourts });
      if (!reply.ok) throw new Error(reply.code);
      return reply.value;
    },
    async submit(reports: readonly Report[], mandates = [...new Set(reports.map((r) => r.nodeId))].map((id) => mandate(id))) {
      const reply = await trader.submit({ mandates, reports });
      if (!reply.ok) throw new Error(reply.code);
      return reply.value;
    },
    async breaches(afterSeq = 0, limit = 500) {
      const reply = await audit.breaches({ afterSeq, limit });
      if (!reply.ok) throw new Error(reply.code);
      return reply.value;
    },
    async prune(policy: RetentionPolicy) {
      const reply = await audit.prune(policy);
      if (!reply.ok) throw new Error(reply.code);
      return reply.value;
    },
    async get(path: string) {
      const reply = await snapshot.handle({ url: `https://aggregator.test${path}`, method: "GET", headers: [], body: null });
      if (!reply.ok) throw new Error(reply.code);
      const { status, headers, body } = reply.value;
      const text = await new Response(body).text();
      return { status, nextStart: new Headers(headers.map(([k, v]): [string, string] => [k, v])).get(NEXT_START_HEADER), body: JSON.parse(text) as unknown };
    },
  };
}

const report = (minute: number, priceTenthsPpl: number, overrides: Partial<Report> = {}): Report => ({
  nodeId: node(1),
  fuelType: "E10",
  priceTenthsPpl,
  reportedAtMs: at(minute),
  pumpChangedAtMs: at(minute),
  ...overrides,
});

const pricesOf = (body: unknown) =>
  Result.getOrThrow(decodeFuelPricesPage(body)).records.map(({ nodeId, prices }) => [
    nodeId,
    ...prices.map((p) => p.priceTenthsPpl as number),
  ]);

describe("price submission", () => {
  // admits: boundary-io: a caller's extra key must be refused at every level of a money request, never dropped.
  test("refuses an undeclared key in a registration or a submission", async () => {
    const worker = makeWorker();
    const extra = { maxPencePerLitre: 1 };
    await expect(worker.register(extra as Partial<ForecourtDetails>)).rejects.toThrow("invalid_rpc_input");
    await expect(worker.submit([{ ...report(0, 1429), ...extra }])).rejects.toThrow("invalid_rpc_input");
    await expect(worker.submit([report(0, 1429)], [{ ...mandate(node(1)), ...extra }])).rejects.toThrow("invalid_rpc_input");
  });

  // admits: integration: entrypoint, rules, SQLite and v1.3 encoder together; an EPOS queue flushing out of order must leave the newest price published and still audit the late one
  test("publishes the newest report whatever order they arrive in", async () => {
    const worker = makeWorker();
    await worker.register({});
    worker.setClock(at(50));
    expect(await worker.submit([report(45, 1429)])).toEqual([{ outcome: "published", lateMinutes: null }]);
    expect(await worker.submit([report(5, 1399)])).toEqual([{ outcome: "superseded", lateMinutes: 45 }]);
    const { status, body } = await worker.get(FUEL_FINDER_V1_3.pricesPath);
    expect(status).toBe(200);
    expect(body).toEqual([
      {
        node_id: node(1),
        trading_name: "Forecourt 1",
        fuel_prices: [
          {
            fuel_type: "E10",
            price: "0142.9000",
            price_last_updated: "2026-12-29T09:45:00.000Z",
            price_change_effective_timestamp: "2026-12-29T09:45:00.000Z",
          },
        ],
      },
    ]);
  });

  // admits: integration: one bad report in a batch must be answered alone, with nothing it carried reaching the store
  test("answers every report in a batch and refuses only the bad ones", async () => {
    const worker = makeWorker();
    await worker.register({}, {});
    worker.setClock(at(10));
    const outcomes = await worker.submit(
      [
        report(1, 1429),
        report(2, 14290),
        report(3, 142),
        report(60, 1429),
        report(4, 1429, { pumpChangedAtMs: at(5) }),
        report(1, 1439),
        report(6, 1429, { nodeId: node(3) }),
        report(6, 1429, { nodeId: node(4) }),
        report(6, 1601, { nodeId: node(2) }),
        report(7, 1600, { nodeId: node(2) }),
      ],
      [mandate(node(1)), mandate(node(2), 1600), mandate(node(4))],
    );
    expect(outcomes.map((o) => (o.outcome === "refused" ? o.code : o.outcome))).toEqual([
      "published",
      "price-out-of-bounds",
      "price-out-of-bounds",
      "timestamp-in-future",
      "timestamp-order",
      "conflicting-report",
      "outside-mandate",
      "unknown-forecourt",
      "above-mandate-price",
      "published",
    ]);
    expect(pricesOf((await worker.get(FUEL_FINDER_V1_3.pricesPath)).body)).toEqual([
      [node(1), 1429],
      [node(2), 1600],
    ]);
  });
});

describe("breach export", () => {
  // admits: integration: 30 minutes exactly is compliant, a retry is not a second breach, and a change from before registration is timed from registration
  test("records each late report once and accuses nobody else", async () => {
    const worker = makeWorker();
    await worker.register({});
    worker.setClock(at(30));
    const compliant = report(0, 1429);
    expect(await worker.submit([compliant, report(1, 1700, { fuelType: "E5", pumpChangedAtMs: at(-600) })])).toEqual([
      { outcome: "published", lateMinutes: null },
      { outcome: "published", lateMinutes: null },
    ]);

    worker.setClock(at(30) + 1);
    const late = report(0, 1759, { fuelType: "B7_STANDARD" });
    expect(await worker.submit([late])).toEqual([{ outcome: "published", lateMinutes: 31 }]);

    worker.setClock(at(90));
    expect(await worker.submit([compliant, late])).toEqual([{ outcome: "duplicate" }, { outcome: "duplicate" }]);
    // The same change confirmed under a new report time.
    expect(await worker.submit([report(80, 1429, { pumpChangedAtMs: at(0) })])).toEqual([
      { outcome: "published", lateMinutes: null },
    ]);

    expect(await worker.breaches()).toEqual({
      breaches: [
        expect.objectContaining({
          nodeId: node(1),
          fuelType: "B7_STANDARD",
          priceTenthsPpl: 1759,
          lateMinutes: 31,
          pumpChangedAtIso: "2026-12-29T09:00:00.000Z",
          receivedAtIso: "2026-12-29T09:30:00.001Z",
          mandateId: "mandate-0001",
        }),
      ],
      nextAfterSeq: null,
    });
  });

  // admits: integration: an export read in pages while breaches are still arriving must neither repeat nor skip one
  test("pages by a number that never moves", async () => {
    const worker = makeWorker();
    await worker.register({});
    worker.setClock(at(200));
    await worker.submit([report(1, 1401), report(2, 1402), report(3, 1403)]);
    const first = await worker.breaches(0, 2);
    await worker.submit([report(4, 1404)]);
    const rest = await worker.breaches(first.nextAfterSeq ?? 0, 5);
    expect([...first.breaches, ...rest.breaches].map((b) => b.priceTenthsPpl as number)).toEqual([1401, 1402, 1403, 1404]);
    expect(rest.nextAfterSeq).toBeNull();
  });
});

describe("v1.3 snapshots", () => {
  // admits: integration: this repo's own v1.3 client rules (`afterPage`) must finish a full 500-record page, a short one, and an exact multiple
  test("pages a baseline the way a v1.3 client reads it", async () => {
    const worker = makeWorker();
    const sites = Array.from({ length: 1000 }, (_, i) => ({ nodeId: node(i + 1) }));
    await worker.register(...sites.slice(0, 500));
    await worker.register(...sites.slice(500));
    worker.setClock(at(1));
    for (const start of [0, 500]) {
      await worker.submit(sites.slice(start, start + 500).map(({ nodeId }) => report(1, 1400, { nodeId })));
    }

    for (const [path, read] of [
      [FUEL_FINDER_V1_3.pricesPath, (body: unknown) => Result.getOrThrow(decodeFuelPricesPage(body))],
      [FUEL_FINDER_V1_3.stationsPath, (body: unknown) => Result.getOrThrow(decodeStationsPage(body))],
    ] as const) {
      const seen: string[] = [];
      const steps: string[] = [];
      for (let batch = 1; steps.at(-1) !== "done"; batch++) {
        const { status, body } = await worker.get(`${path}?batch-number=${batch}`);
        const page = status === 404 ? null : read(body);
        expect(page?.rejected ?? {}).toEqual({});
        seen.push(...(page?.records ?? []).map(({ nodeId }) => nodeId));
        steps.push(afterPage({ batch, effectiveStartMs: null }, page?.received ?? null));
      }
      expect(steps).toEqual(["next", "next", "done"]);
      expect(seen).toEqual(sites.map(({ nodeId }) => nodeId));
    }
  });

  // admits: integration: a report whose pump changed long before the last pull must still reach the next one, even after the registry's clock steps back
  test("an incremental pull from the advertised start misses nothing", async () => {
    const worker = makeWorker();
    await worker.register({}, {});
    worker.setClock(at(60));
    await worker.submit([report(55, 1429)]);
    const { nextStart } = await worker.get(FUEL_FINDER_V1_3.pricesPath);

    worker.setClock(at(58));
    await worker.submit([report(5, 1399, { nodeId: node(2) })]);
    const { body } = await worker.get(
      `${FUEL_FINDER_V1_3.pricesPath}?effective-start-timestamp=${encodeURIComponent(nextStart ?? "")}`,
    );
    expect(pricesOf(body)).toContainEqual([node(2), 1399]);
  });

  // admits: integration: a correction must reach incremental readers, and re-sending the same details must not
  test("republishes a forecourt only when its details change", async () => {
    const worker = makeWorker();
    await worker.register({}, {});
    worker.setClock(at(10));
    expect(await worker.register({}, { closure: "temporary" })).toEqual([{ outcome: "unchanged" }, { outcome: "saved" }]);
    const { body } = await worker.get(`${FUEL_FINDER_V1_3.stationsPath}?effective-start-timestamp=2026-12-29%2009:05:00`);
    expect(Result.getOrThrow(decodeStationsPage(body)).records).toMatchObject([{ nodeId: node(2), isClosed: true }]);
  });

  // admits: integration: a public read of an empty register must not create its database, and bad queries must be problem+json
  test("reads an empty register without creating storage, and refuses bad pages", async () => {
    const worker = makeWorker();
    expect(await worker.get(FUEL_FINDER_V1_3.pricesPath)).toMatchObject({ status: 200, body: [] });
    expect(await worker.breaches()).toEqual({ breaches: [], nextAfterSeq: null });
    expect(worker.registry.isInitialized()).toBe(false);
    for (const query of ["batch-number=0", "batch-number=1001", "effective-start-timestamp=yesterday", "page=1"]) {
      expect((await worker.get(`${FUEL_FINDER_V1_3.pricesPath}?${query}`)).status).toBe(400);
    }
  });
});

describe("retention pruning", () => {
  const DAY = 24 * 60;

  // admits: integration: SQLite retention pruning must preserve live quotes, active-quote duplicate detection, and separate breach retention windows
  test("prunes superseded receipts by window while keeping live quotes and separate breach retention", async () => {
    const worker = makeWorker();
    expect(await worker.prune({ receiptRetentionDays: 30, breachRetentionDays: 365 })).toEqual({
      prunedReceipts: 0,
      prunedBreaches: 0,
      remainingReceipts: 0,
      remainingBreaches: 0,
      cutoffReceiptIso: null,
      cutoffBreachIso: null,
      dryRun: false,
    });
    expect(worker.registry.isInitialized()).toBe(false);

    await worker.register({});
    worker.setClock(at(10));
    await worker.submit([report(5, 1419)]);

    // Late report (40 minutes late) superseded by a newer on-time report on day 2.
    worker.setClock(at(50));
    await worker.submit([report(10, 1429, { pumpChangedAtMs: at(10) })]);

    worker.setClock(at(2 * DAY));
    const latest = report(2 * DAY - 5, 1439);
    await worker.submit([latest]);

    // Advance 40 days: keep-all (null/null) deletes nothing.
    worker.setClock(at(40 * DAY));
    expect(await worker.prune({ receiptRetentionDays: null, breachRetentionDays: null })).toMatchObject({
      prunedReceipts: 0,
      prunedBreaches: 0,
      remainingReceipts: 0,
      remainingBreaches: 0,
    });

    // 30d receipt window + null breach window: dryRun sees 1 superseded on-time receipt (the day-0 one);
    // the day-2 latest quote receipt is protected even if older than 30d, and the day-0 breach is kept.
    expect(await worker.prune({ receiptRetentionDays: 30, breachRetentionDays: null, dryRun: true })).toMatchObject({
      prunedReceipts: 0,
      prunedBreaches: 0,
      remainingReceipts: 1,
      remainingBreaches: 0,
      dryRun: true,
    });

    expect(await worker.prune({ receiptRetentionDays: 30, breachRetentionDays: null })).toMatchObject({
      prunedReceipts: 1,
      prunedBreaches: 0,
      remainingReceipts: 0,
      remainingBreaches: 0,
      dryRun: false,
    });

    // Published price and its duplicate-detection receipt stay intact, and the CMA breach stays intact.
    expect(pricesOf((await worker.get(FUEL_FINDER_V1_3.pricesPath)).body)).toEqual([[node(1), 1439]]);
    expect(await worker.submit([latest])).toEqual([{ outcome: "duplicate" }]);
    expect((await worker.breaches()).breaches).toHaveLength(1);

    // Pruning breaches past 30d removes the superseded breach once the breach window allows it.
    expect(await worker.prune({ receiptRetentionDays: 30, breachRetentionDays: 30 })).toMatchObject({
      prunedReceipts: 0,
      prunedBreaches: 1,
      remainingReceipts: 0,
      remainingBreaches: 0,
      dryRun: false,
    });
    expect((await worker.breaches()).breaches).toHaveLength(0);
  });

  // admits: integration: bounded batch deletion (`limit`) must report remaining rows accurately for chunked DO cleanup
  test("respects limit and reports remaining eligible rows across chunks", async () => {
    const worker = makeWorker();
    await worker.register({});
    worker.setClock(at(10));
    await worker.submit([report(1, 1401), report(2, 1402), report(3, 1403), report(4, 1404)]);

    worker.setClock(at(40 * DAY));
    // 3 superseded on-time receipts eligible; report(4) backs the active quote and is protected.
    expect(await worker.prune({ receiptRetentionDays: 30, breachRetentionDays: null, limit: 2 })).toMatchObject({
      prunedReceipts: 2,
      prunedBreaches: 0,
      remainingReceipts: 1,
      remainingBreaches: 0,
    });
    expect(await worker.prune({ receiptRetentionDays: 30, breachRetentionDays: null, limit: 2 })).toMatchObject({
      prunedReceipts: 1,
      prunedBreaches: 0,
      remainingReceipts: 0,
      remainingBreaches: 0,
    });
    expect(pricesOf((await worker.get(FUEL_FINDER_V1_3.pricesPath)).body)).toEqual([[node(1), 1404]]);
  });
});
