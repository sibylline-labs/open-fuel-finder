import { WorkerEntrypoint } from "cloudflare:workers";
import { Hera, HeraError, type HeraRpcInvokeMeta } from "@sibylline-labs/hera";
import { defineDoor } from "@sibylline-labs/hera/v1/descriptors";
import {
  Admission,
  FindInput,
  ForecourtChangeFor,
  MemberId,
  SERVICE,
  Trader,
  type AdmissionDoor,
  type OperatorDoor,
} from "./contract.ts";
import { REGISTER_KEY, TraderRegister } from "./register.ts";
import { usNamespace } from "./us-namespace.ts";

export { TraderRegister };

/** @pragma:obj srn:obj:fuel/enrolment#submitted (entry) */
export type SubmittedEnrolment = Trader;

export const admitDoor = defineDoor({
  door: "srn:door:open-fuel-finder-enrolment/admit",
  accepts: ["srn:obj:fuel/api-access#verified"],
});

export const operateDoor = defineDoor({
  door: "srn:door:open-fuel-finder-enrolment/operate",
  accepts: ["srn:obj:fuel/enrolment#submitted", "srn:obj:fuel/api-access#verified"],
});

const register = (ctx: ExecutionContext, env: object) =>
  Hera.rpcClient(
    () => {
      const { TraderRegister: own } = ctx.exports as unknown as {
        readonly TraderRegister: DurableObjectNamespace<TraderRegister>;
      };
      return usNamespace(own, env).getByName(REGISTER_KEY);
    },
    { service: "trader-register" },
  );

/** Where the gateway looks up the trader behind a request, and spends one use of its mandate. */
export class AdmissionEntrypoint extends WorkerEntrypoint<object> implements AdmissionDoor {
  find(publicKey: Trader["publicKey"], meta?: HeraRpcInvokeMeta) {
    return Hera.rpcMethod({
      name: "find",
      service: SERVICE,
      input: FindInput,
      handler: (key) => register(this.ctx, this.env).find(key),
    })(publicKey, meta);
  }

  admit(request: Admission, meta?: HeraRpcInvokeMeta) {
    return Hera.rpcMethod({
      name: "admit",
      service: SERVICE,
      input: Admission,
      handler: (admission) => register(this.ctx, this.env).admit(admission),
    })(request, meta);
  }
}

/** Decides who may trade where, so the caller must have checked that an operator is asking. */
export class OperatorEntrypoint extends WorkerEntrypoint<object> implements OperatorDoor {
  enrol(trader: Trader, meta?: HeraRpcInvokeMeta) {
    return Hera.rpcMethod({
      name: "enrol",
      service: SERVICE,
      input: Trader,
      handler: (enrolment) => register(this.ctx, this.env).enrol(enrolment),
    })(trader, meta);
  }

  changeForecourts(input: ForecourtChangeFor, meta?: HeraRpcInvokeMeta) {
    return Hera.rpcMethod({
      name: "changeForecourts",
      service: SERVICE,
      input: ForecourtChangeFor,
      handler: (change) => register(this.ctx, this.env).changeForecourts(change),
    })(input, meta);
  }

  remove(memberId: string, meta?: HeraRpcInvokeMeta) {
    return Hera.rpcMethod({
      name: "remove",
      service: SERVICE,
      input: MemberId,
      handler: (id) => register(this.ctx, this.env).remove(id),
    })(memberId, meta);
  }
}

export default Hera.worker(
  {
    fetch(request: Request): Response {
      if (new URL(request.url).pathname === "/healthz") return Response.json({ ok: true, service: SERVICE });
      return HeraError.toResponse(HeraError.notFound());
    },
  },
  { service: SERVICE },
);
