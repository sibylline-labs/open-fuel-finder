import type { FeedLedger } from "./ledger.ts";

export interface FeedIngestEnv {
  /** @pragma:key srn:key:open-fuel-finder-feed-ingest/FUEL_FINDER_CLIENT_ID */
  readonly FUEL_FINDER_CLIENT_ID?: string;
  /** @pragma:key srn:secret:open-fuel-finder-feed-ingest/FUEL_FINDER_CLIENT_SECRET */
  readonly FUEL_FINDER_CLIENT_SECRET?: string;
  readonly FUEL_EVENTS: Queue;
  readonly FEED_LEDGER: DurableObjectNamespace<FeedLedger>;
}
