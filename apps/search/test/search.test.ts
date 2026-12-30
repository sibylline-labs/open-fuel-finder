import "@sibylline-labs/hera/testing/bun-preload";
import { describe, expect, test } from "bun:test";
import type { ForecourtListing } from "../src/contract.ts";

// Loaded after the preload has registered its `cloudflare:workers` stub.
const { makeTestDurableObjectState } = await import("@sibylline-labs/hera/testing/durable-object");
const { IndexEntrypoint, SearchEntrypoint, SpatialTileIndex } = await import("../src/index.ts");

type TileIndex = InstanceType<typeof SpatialTileIndex>;

interface Stop {
  readonly nodeId: string;
  readonly driveMetres: number;
  readonly netSavingPence: number;
}

interface SearchBody {
  readonly baseline: Stop | null;
  readonly stations: readonly Stop[];
  readonly regions: readonly { readonly region: string }[];
  readonly uk: object;
  readonly attribution?: string;
}

/** Both entrypoints over real objects, each with its own in-memory SQLite. */
function makeWorker() {
  const objects = new Map<string, TileIndex>();
  const namespace = {
    jurisdiction: () => namespace,
    getByName(name: string) {
      const held = objects.get(name);
      if (held) return held;
      const { state } = makeTestDurableObjectState({ idName: name });
      const created = new SpatialTileIndex(state, {});
      objects.set(name, created);
      return created;
    },
  };
  const ctx = { exports: { SpatialTileIndex: namespace } } as unknown as ExecutionContext;
  const search = new SearchEntrypoint(ctx, {});
  const feed = new IndexEntrypoint(ctx, {});
  return {
    objects,
    shard: (name: string) => namespace.getByName(name),
    index: (listings: readonly ForecourtListing[]) => feed.index(listings),
    remove: (nodeIds: readonly string[]) => feed.remove(nodeIds),
    retireOpenFeed: (lastSeenBeforeMs: number | null) => feed.retireOpenFeed({ lastSeenBeforeMs }),
    async get(path: string) {
      const result = await search.handle({
        url: `https://search.test${path}`,
        method: "GET",
        headers: [],
        body: null,
      });
      if (!result.ok) throw new Error(`the entrypoint refused the call: ${result.code}`);
      const { status, body } = result.value;
      return { status, body: (await new Response(body).json()) as SearchBody };
    },
  };
}

function listing(
  nodeId: string,
  [latitude, longitude]: readonly [number, number],
  priceTenthsPpl: number,
  overrides: Partial<ForecourtListing> = {},
  priceLastUpdatedIso = "2026-12-29T10:00:00Z",
): ForecourtListing {
  return {
    nodeId,
    tradingName: `${nodeId} filling station`,
    brand: "Test",
    postcode: "CF10 1EP",
    latitude,
    longitude,
    isMotorway: false,
    isSupermarket: false,
    prices: [{ fuelType: "E10", priceTenthsPpl, priceLastUpdatedIso }],
    ...overrides,
  };
}

const ids = (body: SearchBody) => body.stations.map(({ nodeId }) => nodeId);

describe("search worker", () => {
  // admits: integration: feed batch to HTTP body crosses sharding, SQLite, tile cover and ranking; 51.5 is a tile edge.
  test("finds stations across tiles and ranks a loss-making detour below the closer pump", async () => {
    const worker = makeWorker();
    const indexed = await worker.index([
      listing("close", [51.499, -3.18], 1427),
      listing("cheaper-but-far", [51.545, -3.18], 1407),
      listing("out-of-range", [51.7, -3.18], 1000),
    ]);
    expect(indexed).toMatchObject({ ok: true, value: { stations: 3, pricesChanged: 3, withoutRegion: 0 } });

    const { status, body } = await worker.get("/v1/fuel/nearby?near=51.498,-3.18&fuel=E10&litres=35&mpg=40");
    expect(status).toBe(200);
    expect(ids(body)).toEqual(["close", "cheaper-but-far"]);
    expect(body.baseline?.nodeId).toBe("close");
    expect(body.stations[1]).toMatchObject({ pumpSavingPence: 70, falseEconomy: true });
    expect(body.stations[1]?.netSavingPence).toBeLessThan(0);
  });

  // admits: integration: a delayed retry reaching SQLite after a newer price must not win.
  test("keeps the newer price when an older one arrives late", async () => {
    const worker = makeWorker();
    await worker.index([listing("a", [51.48, -3.18], 1400, {}, "2026-12-29T10:00:00Z")]);
    const late = await worker.index([listing("a", [51.48, -3.18], 1300, {}, "2026-12-29T10:30:00+01:00")]);
    expect(late).toMatchObject({ ok: true, value: { pricesChanged: 0 } });
    const { body } = await worker.get("/v1/fuel/nearby?near=CF10%201EP&fuel=E10");
    expect(body.stations).toMatchObject([{ nodeId: "a", priceTenthsPpl: 1400 }]);
    expect(body.attribution).toContain("GeoNames");
  });

  // admits: integration: only stations in the corridor count, and the detour is the extra distance, not the whole trip.
  test("finds stations along a route", async () => {
    const worker = makeWorker();
    await worker.index([
      listing("on-the-way", [51.51, -2.2], 1450),
      listing("off-the-way", [51.8, -2.2], 1300),
    ]);
    const { body } = await worker.get("/v1/fuel/along-route?from=CF10&to=W1A&fuel=E10");
    expect(ids(body)).toEqual(["on-the-way"]);
    expect(body.stations[0]?.driveMetres).toBeLessThan(2_000);
  });

  // admits: integration: regions come from the postcode, and the UK figure pools stations rather than medians.
  test("compares motorway and supermarket prices by region", async () => {
    const worker = makeWorker();
    await worker.index([
      listing("m4", [51.5, -3.3], 1700, { isMotorway: true }),
      listing("asda", [51.48, -3.18], 1380, { isSupermarket: true }),
      listing("tesco", [53.48, -2.24], 1360, { isSupermarket: true, postcode: "M1 1AE" }),
    ]);
    const { body } = await worker.get("/v1/fuel/spreads?fuel=E10");
    expect(body.regions).toHaveLength(12);
    expect(body.regions.find(({ region }) => region === "wales")).toMatchObject({
      spreadTenthsPpl: 320,
      spreadPencePerFill: 1760,
    });
    expect(body.uk).toMatchObject({ spreadTenthsPpl: 330, supermarket: { stations: 2 } });
  });

  // admits: integration: placement bookkeeping across directory, tile and region objects
  test("takes closed and moved stations out of the places they were", async () => {
    const worker = makeWorker();
    const shut = listing("shut", [51.48, -3.18], 1400);
    await worker.index([shut, listing("mover", [51.48, -3.18], 1400)]);
    await worker.index([listing("mover", [53.48, -2.24], 1400, { postcode: "M1 1AE" })]);
    expect(await worker.remove(["shut", "never-seen"])).toMatchObject({ ok: true, value: { removed: 1 } });

    expect(ids((await worker.get("/v1/fuel/nearby?near=51.48,-3.18&fuel=E10")).body)).toEqual([]);
    const wales = await worker.get("/v1/fuel/spreads?fuel=E10&region=wales");
    expect(wales.body.regions).toMatchObject([{ supermarket: { stations: 0 }, motorway: { stations: 0 } }]);
    expect(JSON.stringify(wales.body.regions)).not.toContain("1400");
    expect(ids((await worker.get("/v1/fuel/nearby?near=53.48,-2.24&fuel=E10")).body)).toEqual(["mover"]);
  });

  // admits: integration: a move that fails part-way, or a repeated id, must not leave a copy removal cannot find
  test("leaves no unremovable copy after a failed move or a repeated id", async () => {
    const worker = makeWorker();
    await worker.index([listing("a", [51.48, -3.18], 1400)]);
    const moved = listing("a", [53.48, -2.24], 1400, { postcode: "M1 1AE" });
    const region = worker.shard("region:north-west");
    region.upsert = () => Promise.reject(new Error("shard down"));
    expect(await worker.index([moved])).toMatchObject({ ok: false });
    await worker.index([listing("d", [51.48, -3.18], 1400), listing("d", [55.95, -3.19], 1400)]);
    await worker.remove(["a", "d"]);
    for (const near of ["51.48,-3.18", "53.48,-2.24", "55.95,-3.19"]) {
      expect(ids((await worker.get(`/v1/fuel/nearby?near=${near}&fuel=E10`)).body)).toEqual([]);
    }
  });

  // admits: integration: retirement must find ids in the directory, spare statutory ones and judge age by the last sighting
  test("retires open-feed stations unseen since a time, or all of them, and no statutory one", async () => {
    const worker = makeWorker();
    const at: readonly [number, number] = [51.48, -3.18];
    const statutory = "a".repeat(64);
    const old = "2026-12-20T10:00:00Z";
    await worker.index([
      listing(statutory, at, 1400, {}, old),
      listing("asda:gone", at, 1401, {}, old),
      listing("asda:seen", at, 1402, {}, old),
    ]);
    // Republished at the same price: seen again.
    await worker.index([listing("asda:seen", at, 1402)]);
    const found = async () => ids((await worker.get("/v1/fuel/nearby?near=51.48,-3.18&fuel=E10")).body).toSorted();

    const aged = await worker.retireOpenFeed(Date.parse("2026-12-25T00:00:00Z"));
    expect(aged).toMatchObject({ ok: true, value: { removed: 1 } });
    expect(await found()).toEqual([statutory, "asda:seen"]);

    expect(await worker.retireOpenFeed(null)).toMatchObject({ ok: true, value: { removed: 1 } });
    expect(await found()).toEqual([statutory]);
  });

  // admits: integration: public reads of empty places must not allocate a database for each tile.
  test("answers an empty area without creating storage", async () => {
    const worker = makeWorker();
    const { status, body } = await worker.get("/v1/fuel/nearby?near=57.1,-5.5&fuel=HVO&radiusMiles=25");
    expect(status).toBe(200);
    expect(body).toMatchObject({ stationsFound: 0, baseline: null, stations: [] });
    expect([...worker.objects.values()].some((object) => object.isInitialized())).toBe(false);
  });

  // admits: integration: refusals must be problem+json from the route layer, not a 200 with no stations.
  test.each([
    ["/v1/fuel/nearby?near=ZZ99&fuel=E10", 404],
    ["/v1/fuel/nearby?near=48.85,2.35&fuel=E10", 400],
    ["/v1/fuel/nearby?near=CF10&fuel=E10&mpg=0", 400],
    ["/v1/fuel/nearby?near=CF10&fuel=E10&mpg=40&l100km=7", 400],
    ["/v1/fuel/along-route?from=CF10&fuel=E10", 400],
    ["/v1/fuel/spreads?fuel=E10&region=atlantis", 400],
  ])("refuses %s", async (path, status) => {
    expect((await makeWorker().get(path)).status).toBe(status);
  });
});
