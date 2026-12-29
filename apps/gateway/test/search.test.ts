import "@sibylline-labs/hera/testing/bun-preload";
import { expect, test } from "bun:test";
import { UK_SEED_PACK } from "@open-fuel-finder/fuel-core";

// Loaded after the preload has registered its `cloudflare:workers` stub.
const { makeTestDurableObjectState } = await import("@sibylline-labs/hera/testing/durable-object");
const { IndexEntrypoint, SearchEntrypoint, SpatialTileIndex } = await import("../../search/src/index.ts");
const gateway = (await import("../src/index.ts")).default;

// admits: integration: gateway forwarding, the RPC envelope and search over the seed pack
test("serves ranked Cardiff stations on the gateway", async () => {
  const objects = new Map<string, InstanceType<typeof SpatialTileIndex>>();
  const namespace = {
    jurisdiction: () => namespace,
    getByName(name: string) {
      const held = objects.get(name) ?? new SpatialTileIndex(makeTestDurableObjectState({ idName: name }).state, {});
      objects.set(name, held);
      return held;
    },
  };
  const ctx = { exports: { SpatialTileIndex: namespace } } as unknown as ExecutionContext;
  expect(await new IndexEntrypoint(ctx, {}).index(UK_SEED_PACK)).toMatchObject({ ok: true });

  // The platform always passes a context; the worker type here does not declare it.
  const handler = gateway as unknown as { fetch(req: Request, env: object, ctx: object): Promise<Response> };
  const response = await handler.fetch(
    new Request("https://gateway.test/v1/fuel/nearby?near=CF10&fuel=E10"),
    { SEARCH: new SearchEntrypoint(ctx, {}) },
    { waitUntil: () => undefined, passThroughOnException: () => undefined },
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { stations: { tradingName: string; netSavingPence: number }[] };
  const savings = body.stations.map(({ netSavingPence }) => netSavingPence);
  expect(body.stations.length).toBeGreaterThan(1);
  expect(body.stations.every(({ tradingName }) => tradingName.includes("Cardiff"))).toBe(true);
  expect(savings).toEqual(savings.toSorted((a, b) => b - a));
});
