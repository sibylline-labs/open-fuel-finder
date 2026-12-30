import { WorkerEntrypoint } from "cloudflare:workers";
import {
  Hera,
  type HeraRpcInvokeMeta,
  type HeraRpcResult,
  type HttpRpcReply,
  type HttpRpcRequest,
} from "@sibylline-labs/hera";
import { defineDoor } from "@sibylline-labs/hera/v1/descriptors";
import { STATUTORY_REPORTING_SLA_MS } from "@open-fuel-finder/fuel-core";
import { BreachQuery, Registration, RetentionPolicy, SERVICE, Submission } from "./contract.ts";
import { ForecourtRegistry, REGISTRY_KEY } from "./registry.ts";
import { makeSnapshotRoutes } from "./routes.ts";
import { usNamespace } from "./us-namespace.ts";

export { ForecourtRegistry };

/** @pragma:obj srn:obj:fuel/submission#received (entry) */
export type ReceivedSubmission = Submission;

export const submitDoor = defineDoor({
  door: "srn:door:open-fuel-finder-aggregator/submit",
  accepts: ["srn:obj:fuel/submission#received", "srn:obj:fuel/mandate#verified"],
});

export const snapshotDoor = defineDoor({
  door: "srn:door:open-fuel-finder-aggregator/snapshot",
  accepts: ["srn:obj:fuel/query#raw"],
  open: { because: "published forecourt details and prices, open data under OGL3" },
});

export const auditDoor = defineDoor({
  door: "srn:door:open-fuel-finder-aggregator/audit",
  accepts: ["srn:obj:fuel/api-access#verified"],
});

function registryOf(ctx: ExecutionContext, env: object) {
  const { ForecourtRegistry: own } = ctx.exports as unknown as {
    readonly ForecourtRegistry: DurableObjectNamespace<ForecourtRegistry>;
  };
  return usNamespace(own, env).getByName(REGISTRY_KEY);
}

const callRegistry = (ctx: ExecutionContext, env: object) =>
  Hera.rpcClient(() => registryOf(ctx, env), { service: "forecourt-registry" });

/** Where the gateway sends what a trader reports, with the mandates it has verified. */
export class AggregatorEntrypoint extends WorkerEntrypoint<object> {
  register(input: Registration, meta?: HeraRpcInvokeMeta) {
    return Hera.rpcMethod({
      name: "register",
      service: SERVICE,
      input: Registration,
      handler: (registration) => callRegistry(this.ctx, this.env).register(registration),
    })(input, meta);
  }

  submit(input: Submission, meta?: HeraRpcInvokeMeta) {
    return Hera.rpcMethod({
      name: "submit",
      service: SERVICE,
      input: Submission,
      handler: (submission) => callRegistry(this.ctx, this.env).submit(submission),
    })(input, meta);
  }
}

/** The two v1.3 routes, for a binding that can only read; pair it with `Hera.httpRpcClient`. */
export class SnapshotEntrypoint extends WorkerEntrypoint<object> {
  handle(input: HttpRpcRequest, meta?: HeraRpcInvokeMeta): Promise<HeraRpcResult<HttpRpcReply>> {
    return Hera.httpRpcMethod("handle", {
      service: SERVICE,
      router: Hera.router(makeSnapshotRoutes(() => registryOf(this.ctx, this.env))),
    })(input, meta);
  }
}

/** Late reports for the CMA and configurable retention pruning. Caller must have checked who is asking. */
export class AuditEntrypoint extends WorkerEntrypoint<object> {
  breaches(query: BreachQuery, meta?: HeraRpcInvokeMeta) {
    return Hera.rpcMethod({
      name: "breaches",
      service: SERVICE,
      input: BreachQuery,
      handler: (request) => callRegistry(this.ctx, this.env).breaches(request),
    })(query, meta);
  }

  prune(policy: RetentionPolicy, meta?: HeraRpcInvokeMeta) {
    return Hera.rpcMethod({
      name: "prune",
      service: SERVICE,
      input: RetentionPolicy,
      handler: (request) => callRegistry(this.ctx, this.env).prune(request),
    })(policy, meta);
  }
}

export default Hera.worker(
  {
    fetch() {
      return Response.json({ ok: true, service: SERVICE, slaMinutes: STATUTORY_REPORTING_SLA_MS / 60_000 });
    },
  },
  { service: SERVICE },
);
