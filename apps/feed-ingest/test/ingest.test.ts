import "@sibylline-labs/hera/testing/bun-preload";
import { beforeEach, describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type { FeedIngestEnv, FeedLedger as Ledger } from "../src/index.ts";
import type { FuelEvent } from "../src/events.ts";

// The Worker imports `cloudflare:workers`, which the preload above stubs, so it loads afterwards.
const { FeedLedger } = await import("../src/index.ts");
const { pollAll } = await import("../src/poll.ts");
const { HeraTest } = await import("@sibylline-labs/hera/testing/durable-object");

const NODE = "0028acef5f3afc41c7e7d56fb285a940dfb64d6fea01cb4accd79c148321112d";

class FuelEventsQueue {
  readonly delivered: FuelEvent[] = [];
  isDown = false;
  sendBatch(messages: Iterable<{ body: FuelEvent }>): Promise<void> {
    if (this.isDown) return Promise.reject(new Error("queue down"));
    for (const message of messages) this.delivered.push(message.body);
    return Promise.resolve();
  }
}

function deployment(credentials: Partial<FeedIngestEnv> = {}) {
  const queue = new FuelEventsQueue();
  const ledgers = new Map<string, Ledger>();
  const namespace = {
    jurisdiction: () => namespace,
    getByName: (name: string) => {
      const existing = ledgers.get(name);
      if (existing) return existing;
      const ledger = new FeedLedger(HeraTest.makeTestDurableObjectState().state, env);
      ledgers.set(name, ledger);
      return ledger;
    },
  };
  const search = {
    indexed: [] as string[],
    removed: [] as string[],
    retired: [] as (number | null)[],
    isDown: false,
    index(listings: readonly { nodeId: string }[]) {
      if (this.isDown) return Promise.reject(new Error("search down"));
      this.indexed.push(...listings.map(({ nodeId }) => nodeId));
      return Promise.resolve({ ok: true, value: {} });
    },
    remove(nodeIds: readonly string[]) {
      this.removed.push(...nodeIds);
      return Promise.resolve({ ok: true, value: {} });
    },
    retireOpenFeed({ lastSeenBeforeMs }: { lastSeenBeforeMs: number | null }) {
      this.retired.push(lastSeenBeforeMs);
      return Promise.resolve({ ok: true, value: { removed: 0 } });
    },
  };
  const env = {
    ...credentials,
    SEARCH_INDEX: search,
    FUEL_EVENTS: queue,
    FEED_LEDGER: namespace,
  } as unknown as FeedIngestEnv;
  const drain = async (advance = 0) => {
    for (const ledger of ledgers.values()) await HeraTest.triggerAlarm(ledger, advance);
  };
  return { env, queue, ledgers, drain, search };
}

type Route = (request: Request) => Response | undefined;

const fetching = (route: Route): typeof globalThis.fetch =>
  Object.assign(
    (input: RequestInfo | URL, init?: RequestInit) =>
      Promise.resolve(route(new Request(input, init)) ?? new Response("unrouted", { status: 404 })),
    { preconnect: () => undefined },
  );

/** Polls once; answers whether the run counted as a success. */
const poll = async (env: FeedIngestEnv, route: Route): Promise<boolean> =>
  Exit.isSuccess(await Effect.runPromiseExit(pollAll(env, { fetch: fetching(route), requestGapMs: 0 })));

/** One real Cardiff forecourt; only Asda answers, so the other feeds exercise partial failure. */
const asda =
  (publishedAt: Date, prices: Record<string, number>): Route =>
  (request) => {
    if (!request.url.includes("storelocator.asda.com")) return undefined;
    const [date, time] = publishedAt.toISOString().slice(0, 19).split("T") as [string, string];
    return Response.json({
      last_updated: `${date.split("-").toReversed().join("/")} ${time}`,
      stations: [
        {
          site_id: "gcjsxx3099sd",
          brand: "Asda",
          address: "Ferry Road Retail Park, Cardiff",
          postcode: "CF11 0JR",
          location: { latitude: 51.455816, longitude: -3.183209 },
          prices,
        },
      ],
    });
  };
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

const priceRecord = (nodeId: string, price: string, changedAt: string, reportedAt: string) => ({
  node_id: nodeId,
  trading_name: "FORECOURT 4",
  fuel_prices: [
    { fuel_type: "E10", price, price_last_updated: reportedAt, price_change_effective_timestamp: changedAt },
  ],
});

describe("zero-credential poll of the open retailer feeds", () => {
  // admits: integration: poller, normaliser, ledger, outbox and queue sink together; the >2.0p edge, the silent first sighting and redelivery after a queue outage exist only across them
  test("raises one event for a move over 2p, and delivers it once the queue recovers", async () => {
    const { env, queue, drain } = deployment();
    expect(await poll(env, asda(hoursAgo(3), { E10: 143.7, B7: 176.7 }))).toBe(true);
    await drain();
    expect(queue.delivered).toEqual([]);

    queue.isDown = true;
    await poll(env, asda(hoursAgo(2), { E10: 145.7, B7: 174.6 }));
    await drain();
    expect(queue.delivered).toEqual([]);

    queue.isDown = false;
    await drain(600_000);
    expect(queue.delivered).toMatchObject([
      {
        kind: "price-swing",
        nodeId: "asda:gcjsxx3099sd",
        fuelType: "B7_STANDARD",
        previousTenthsPpl: 1767,
        priceTenthsPpl: 1746,
        deltaTenthsPpl: -21,
      },
    ]);
  });

  // admits: integration: a cached, older feed copy served after a newer one must not roll prices back and raise a false swing
  test("ignores a feed copy older than the one already recorded", async () => {
    const { env, queue, drain } = deployment();
    await poll(env, asda(hoursAgo(1), { E10: 143.7 }));
    await poll(env, asda(hoursAgo(5), { E10: 159.9 }));
    await drain();
    expect(queue.delivered).toEqual([]);
  });

  // admits: integration: the cron run must be marked failed when every source is down, and stations still age out of search
  test("fails when no feed answers, and still retires stations unseen for 72 hours", async () => {
    const { env, search } = deployment();
    const before = hoursAgo(72).getTime();
    expect(await poll(env, () => undefined)).toBe(false);
    expect(search.retired).toHaveLength(1);
    expect(search.retired[0]).toBeGreaterThanOrEqual(before);
    expect(search.retired[0]).toBeLessThanOrEqual(hoursAgo(72).getTime());
  });
});

const forecourt = (nodeId: string, closed = false) => ({
  node_id: nodeId,
  trading_name: "FORECOURT 4",
  temporary_closure: closed,
  is_motorway_service_station: false,
  is_supermarket_service_station: false,
  location: { postcode: "CF10 1EP", latitude: "51.48", longitude: "-3.18" },
});

describe("statutory poll with Fuel Finder credentials", () => {
  const credentials = { FUEL_FINDER_CLIENT_ID: "client", FUEL_FINDER_CLIENT_SECRET: "secret" };
  let requests: URL[] = [];
  beforeEach(() => {
    requests = [];
  });

  const filler = Array.from({ length: 500 }, (_, i) =>
    priceRecord(i.toString(16).padStart(64, "0"), "0150.0000", "2026-12-29T09:00:00", "2026-12-29T09:05:00"),
  );

  const api =
    (pages: readonly unknown[], stationList: readonly unknown[] = [forecourt(NODE)]): Route =>
    (request) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/v1/oauth/generate_access_token") {
        return Response.json({ success: true, data: { access_token: "tok", token_type: "Bearer", expires_in: 3600 } });
      }
      requests.push(url);
      if (request.headers.get("authorization") !== "Bearer tok") return new Response("{}", { status: 403 });
      const batch = Number(url.searchParams.get("batch-number"));
      const page = url.pathname === "/api/v1/pfs" ? (batch === 1 ? stationList : undefined) : pages[batch - 1];
      return page === undefined ? undefined : Response.json(page);
    };

  // admits: integration: paging, the incremental cursor and the 30-minute breach rule against stored state; a resent unchanged price must not count as a second breach
  test("pages the baseline, then raises a breach once from an incremental pull", async () => {
    const { env, queue, drain } = deployment(credentials);
    const first = priceRecord(NODE, "0142.7000", "2026-12-29T10:00:00", "2026-12-29T10:30:00");
    expect(await poll(env, api([filler, [first]]))).toBe(true);
    expect(requests.map((url) => url.searchParams.get("batch-number"))).toEqual(["1", "2", "1"]);
    expect(requests[0]!.searchParams.has("effective-start-timestamp")).toBe(false);

    requests = [];
    const late = priceRecord(NODE, "0143.7000", "2026-12-29T11:00:00", "2026-12-29T11:30:01");
    await poll(env, api([[late]]));
    expect(requests[0]!.searchParams.get("effective-start-timestamp")).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
    await poll(env, api([[priceRecord(NODE, "0143.7000", "2026-12-29T11:00:00", "2026-12-29T12:00:00")]]));
    await drain();
    expect(queue.delivered).toMatchObject([
      { kind: "sla-breach", nodeId: NODE, fuelType: "E10", lagMinutes: 31, reportedAtIso: "2026-12-29T11:30:01.000Z" },
    ]);
  });

  // admits: integration: station list, price join and closure reach search; an index outage must hold the cursor without losing the price
  test("indexes open forecourts, removes closed ones and holds the cursor when search is down", async () => {
    const { env, ledgers, search } = deployment(credentials);
    const price = priceRecord(NODE, "0142.7000", "2026-12-29T10:00:00", "2026-12-29T10:05:00");
    const shut = "f".repeat(64);
    search.isDown = true;
    expect(await poll(env, api([[price]], [forecourt(NODE), forecourt(shut, true)]))).toBe(true);
    expect(await ledgers.get("fuel-finder")!.cursor()).toEqual({ ok: true, value: null });
    // Open-feed copies stay until the statutory stations that replace them are in.
    expect(search.retired).toEqual([]);

    search.isDown = false;
    await poll(env, api([[price]], [forecourt(NODE), forecourt(shut, true)]));
    expect(search.indexed).toEqual([NODE]);
    expect(search.retired).toEqual([null]);
    // Closures were applied on both polls; the index being down did not hold them back.
    expect(search.removed).toEqual([shut, shut]);
  });

  // admits: integration: an upstream blank page mid-pull must leave the cursor unset, or the next poll skips the missing forecourts
  test("records nothing when a page comes back empty mid-pull", async () => {
    const { env, ledgers } = deployment(credentials);
    expect(await poll(env, api([filler, []]))).toBe(false);
    expect(requests).toHaveLength(4);
    expect(await ledgers.get("fuel-finder")!.cursor()).toEqual({ ok: true, value: null });
  });
});
