import type { HeraRpcResult } from "@sibylline-labs/hera";
import type { ForecourtListing, RetireRequest } from "../../search/src/contract.ts";
import type { FeedLedger } from "./ledger.ts";

/** The search Worker's `IndexEntrypoint`. */
export interface SearchIndex {
  index(listings: readonly ForecourtListing[]): Promise<HeraRpcResult<unknown>>;
  remove(nodeIds: readonly string[]): Promise<HeraRpcResult<unknown>>;
  retireOpenFeed(request: RetireRequest): Promise<HeraRpcResult<{ readonly removed: number }>>;
}

export interface FeedIngestEnv {
  /** @pragma:key srn:key:open-fuel-finder-feed-ingest/FUEL_FINDER_CLIENT_ID */
  readonly FUEL_FINDER_CLIENT_ID?: string;
  /** @pragma:key srn:secret:open-fuel-finder-feed-ingest/FUEL_FINDER_CLIENT_SECRET */
  readonly FUEL_FINDER_CLIENT_SECRET?: string;
  readonly SEARCH_INDEX: SearchIndex;
  readonly FUEL_EVENTS: Queue;
  readonly FEED_LEDGER: DurableObjectNamespace<FeedLedger>;
}
