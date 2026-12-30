import { WorkerEntrypoint } from "cloudflare:workers";
import {
  Hera,
  HeraError,
  type HeraRpcInvokeMeta,
  type HeraRpcResult,
  type HttpRpcReply,
  type HttpRpcRequest,
} from "@sibylline-labs/hera";
import { defineDoor } from "@sibylline-labs/hera/v1/descriptors";
import {
  ListingBatch,
  RemovalBatch,
  RetireRequest,
  SERVICE,
  type ForecourtListing,
  type ShardLookup,
} from "./contract.ts";
import { indexStations, removeStations, retireOpenFeed } from "./index-stations.ts";
import { makeSearchRoutes } from "./routes.ts";
import { SpatialTileIndex } from "./spatial-tile-index.ts";
import { usNamespace } from "./us-namespace.ts";

export { SpatialTileIndex };

/** @pragma:obj srn:obj:fuel/listing#raw (entry) */
export type RawForecourtListing = ForecourtListing;

export const nearbyDoor = defineDoor({
  door: "srn:door:open-fuel-finder-search/nearby",
  accepts: ["srn:obj:fuel/query#raw"],
  open: { because: "public OGL3 UK road fuel price and detour-adjusted savings search" },
});

export const indexDoor = defineDoor({
  door: "srn:door:open-fuel-finder-search/index",
  accepts: ["srn:obj:fuel/listing#raw"],
  open: { because: "published forecourt prices, reachable only over the feed Worker's service binding" },
});

function shardsOf(ctx: ExecutionContext, env: object): ShardLookup {
  const { SpatialTileIndex: own } = ctx.exports as unknown as {
    readonly SpatialTileIndex: DurableObjectNamespace<SpatialTileIndex>;
  };
  const namespace = usNamespace(own, env);
  return (key) => namespace.getByName(key);
}

/** The three `/v1/fuel` routes, for the gateway's service binding; pair it with `Hera.httpRpcClient`. */
export class SearchEntrypoint extends WorkerEntrypoint<object> {
  handle(input: HttpRpcRequest, meta?: HeraRpcInvokeMeta): Promise<HeraRpcResult<HttpRpcReply>> {
    return Hera.httpRpcMethod("handle", {
      service: SERVICE,
      router: Hera.router(makeSearchRoutes(shardsOf(this.ctx, this.env))),
    })(input, meta);
  }
}

/** Where a feed sends the stations it has read, at most `MAX_LISTINGS` a call. */
export class IndexEntrypoint extends WorkerEntrypoint<object> {
  index(listings: readonly ForecourtListing[], meta?: HeraRpcInvokeMeta) {
    return Hera.rpcMethod({
      name: "index",
      service: SERVICE,
      input: ListingBatch,
      handler: (batch) => indexStations(shardsOf(this.ctx, this.env), batch),
    })(listings, meta);
  }

  /** For stations a feed reports closed. */
  remove(nodeIds: readonly string[], meta?: HeraRpcInvokeMeta) {
    return Hera.rpcMethod({
      name: "remove",
      service: SERVICE,
      input: RemovalBatch,
      handler: (batch) => removeStations(shardsOf(this.ctx, this.env), batch),
    })(nodeIds, meta);
  }

  /** For open-feed stations that have stopped appearing, or been replaced by statutory ones. */
  retireOpenFeed(request: RetireRequest, meta?: HeraRpcInvokeMeta) {
    return Hera.rpcMethod({
      name: "retireOpenFeed",
      service: SERVICE,
      input: RetireRequest,
      handler: (input) => retireOpenFeed(shardsOf(this.ctx, this.env), input),
    })(request, meta);
  }
}

export default Hera.worker(
  {
    fetch(request: Request): Response {
      if (new URL(request.url).pathname === "/healthz") {
        return Response.json({ ok: true, service: SERVICE });
      }
      return HeraError.toResponse(HeraError.notFound());
    },
  },
  { service: SERVICE },
);
