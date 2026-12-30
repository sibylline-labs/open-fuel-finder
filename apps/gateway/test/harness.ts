/** The gateway in front of the real aggregator, enrolment and search Workers, their Durable Objects held in memory. */
import "@sibylline-labs/hera/testing/bun-preload";
import type { Submission } from "@open-fuel-finder/aggregator/contract";
import type { GatewayEnv } from "../src/env.ts";

// Loaded after the preload has registered its `cloudflare:workers` stub.
const { makeTestDurableObjectState } = await import("@sibylline-labs/hera/testing/durable-object");
const aggregator = await import("../../aggregator/src/index.ts");
const enrolment = await import("../../enrolment/src/index.ts");
const search = await import("../../search/src/index.ts");
const gateway = (await import("../src/index.ts")).default as unknown as {
  fetch(request: Request, env: object, ctx: object): Promise<Response>;
};

export type GatewaySecrets = Pick<GatewayEnv, "SESSION_SIGNING_KEY" | "OAUTH_CLIENTS">;

type TestState = ReturnType<typeof makeTestDurableObjectState>;

function namespaceOf(make: (state: TestState["state"]) => object) {
  const objects = new Map<string, { readonly object: object; readonly harness: TestState }>();
  const namespace = {
    jurisdiction: () => namespace,
    getByName(name: string) {
      let held = objects.get(name);
      if (!held) {
        const harness = makeTestDurableObjectState({ idName: name });
        held = { object: make(harness.state), harness };
        objects.set(name, held);
      }
      held.harness.setClock(Date.now());
      return held.object;
    },
  };
  return namespace;
}

/** A value as a binding would carry it: a plain copy, so nothing is shared by reference. */
const overBinding = <A>(value: A): A => structuredClone(value);

export function makeStack(secrets: GatewaySecrets) {
  const ctx = {
    exports: {
      ForecourtRegistry: namespaceOf((state) => new aggregator.ForecourtRegistry(state, {})),
      TraderRegister: namespaceOf((state) => new enrolment.TraderRegister(state, {})),
      SpatialTileIndex: namespaceOf((state) => new search.SpatialTileIndex(state, {})),
    },
  } as unknown as ExecutionContext;
  const writes = new aggregator.AggregatorEntrypoint(ctx, {});
  let aggregatorWrites = 0;
  const env = {
    ...secrets,
    FEED_INGEST: {},
    SEARCH: new search.SearchEntrypoint(ctx, {}),
    SNAPSHOT: new aggregator.SnapshotEntrypoint(ctx, {}),
    AUDIT: new aggregator.AuditEntrypoint(ctx, {}),
    ADMISSION: new enrolment.AdmissionEntrypoint(ctx, {}),
    ENROLMENT: new enrolment.OperatorEntrypoint(ctx, {}),
    AGGREGATOR: {
      register: (input: Parameters<typeof writes.register>[0]) => {
        aggregatorWrites += 1;
        return writes.register(overBinding(input));
      },
      submit: (input: Submission) => {
        aggregatorWrites += 1;
        return writes.submit(overBinding(input));
      },
    },
  };
  return {
    index: new search.IndexEntrypoint(ctx, {}),
    gateway: (request: Request) =>
      gateway.fetch(request, env, { waitUntil: () => undefined, passThroughOnException: () => undefined }),
    /** Calls the gateway has made on the aggregator's write binding. */
    aggregatorWrites: () => aggregatorWrites,
    /** Straight to the aggregator, as if the gateway had been got past. */
    submitDirect: (input: Submission) => writes.submit(input),
  };
}
