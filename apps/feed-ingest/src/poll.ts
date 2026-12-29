import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import { Hera, HeraError } from "@sibylline-labs/hera";
import { HeraHttpError, RateLimitedError } from "@sibylline-labs/hera/http";
import { createHeraLogger } from "@sibylline-labs/hera/logger";
import { RETAILER_FEEDS } from "@open-fuel-finder/fuel-core";
import type { FeedIngestEnv } from "./env.ts";
import type { PollCursor } from "./ledger.ts";
import {
  pullRetailerFeed,
  pullStatutoryPrices,
  type FuelFinderCredentials,
  type PollFailure,
  type Pull,
  type UpstreamOptions,
} from "./upstream.ts";
import { usNamespace } from "./us-namespace.ts";

export const SERVICE = "open-fuel-finder-feed-ingest";

const log = createHeraLogger({
  service: SERVICE,
  events: ["feed.recorded", "feed.failed", "feed.credentials_incomplete"] as const,
});

/** A full baseline is re-read daily, which picks up anything an incremental window missed. */
const BASELINE_EVERY_MS = 24 * 60 * 60 * 1000;
/** Incremental pulls overlap, since a late submission can take effect before the previous poll. */
const CURSOR_OVERLAP_MS = 2 * 60 * 60 * 1000;

const STATUTORY_SOURCE = "fuel-finder";

export type CredentialState = FuelFinderCredentials | "none" | "incomplete";

export function readCredentials(
  env: Pick<FeedIngestEnv, "FUEL_FINDER_CLIENT_ID" | "FUEL_FINDER_CLIENT_SECRET">,
): CredentialState {
  const clientId = env.FUEL_FINDER_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.FUEL_FINDER_CLIENT_SECRET?.trim() ?? "";
  if (clientId === "" && clientSecret === "") return "none";
  if (clientId === "" || clientSecret === "") return "incomplete";
  return { clientId, clientSecret: Redacted.make(clientSecret) };
}

/** Every source this deployment reads: the statutory API when it has credentials, else the open feeds. */
export function activeSources(credentials: CredentialState): readonly string[] {
  return typeof credentials === "string" ? RETAILER_FEEDS.map((feed) => feed.id) : [STATUTORY_SOURCE];
}

export const ledgerFor = (env: FeedIngestEnv, source: string) =>
  Hera.rpcClient(() => usNamespace(env.FEED_LEDGER, env).getByName(source), { service: "feed-ledger" });

export function effectiveStartFor(cursor: PollCursor | null, nowMs: number): number | null {
  if (cursor === null || nowMs - cursor.baselineAtMs >= BASELINE_EVERY_MS) return null;
  return cursor.polledAtMs - CURSOR_OVERLAP_MS;
}

/** A stable code for a failed pull. Upstream text and URLs stay out of the logs. */
function failureCode(error: PollFailure | HeraError): string {
  if (error instanceof HeraHttpError) {
    return error.status === undefined ? error.reason : `${error.reason}:${error.status}`;
  }
  return error instanceof RateLimitedError ? "rate-limited" : error.code;
}

const pollSource = Effect.fn("FeedIngest.pollSource")(function* (
  env: FeedIngestEnv,
  source: string,
  pull: (cursor: PollCursor | null, nowMs: number) => Effect.Effect<Pull & { readonly isBaseline: boolean }, PollFailure>,
) {
  const ledger = ledgerFor(env, source);
  const polledAtMs = yield* Clock.currentTimeMillis;
  const pulled = yield* pull(yield* ledger.cursor(), polledAtMs);
  const summary = yield* ledger.record({
    observations: pulled.observations,
    polledAtMs,
    isBaseline: pulled.isBaseline,
  });
  yield* log.info("feed.recorded", { source, received: pulled.received, rejected: pulled.rejected, ...summary });
});

/**
 * Polls every active source in turn. One source failing does not stop the rest; the poll fails only
 * when all of them did, so the cron run is marked failed when nothing at all was ingested.
 */
export const pollAll = Effect.fn("FeedIngest.pollAll")(function* (env: FeedIngestEnv, options: UpstreamOptions = {}) {
  const credentials = readCredentials(env);
  if (credentials === "incomplete") yield* log.error("feed.credentials_incomplete", {});

  const polls =
    typeof credentials === "string"
      ? RETAILER_FEEDS.map((feed) => ({
          source: feed.id as string,
          run: pollSource(env, feed.id, () =>
            Effect.map(pullRetailerFeed(feed, options), (pull) => ({ ...pull, isBaseline: true })),
          ),
        }))
      : [
          {
            source: STATUTORY_SOURCE,
            run: pollSource(env, STATUTORY_SOURCE, (cursor, nowMs) => {
              const start = effectiveStartFor(cursor, nowMs);
              return Effect.map(pullStatutoryPrices(credentials, start, options), (pull) => ({
                ...pull,
                isBaseline: start === null,
              }));
            }),
          },
        ];

  let recorded = 0;
  for (const { source, run } of polls) {
    const outcome = yield* Effect.result(run);
    if (Result.isSuccess(outcome)) recorded += 1;
    else yield* log.error("feed.failed", { source, code: failureCode(outcome.failure) });
  }
  if (recorded === 0) return yield* HeraError.serviceUnavailable("No fuel price source could be ingested");
  return { polled: polls.length, recorded };
});
