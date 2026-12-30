import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import { Hera, HeraError } from "@sibylline-labs/hera";
import { HeraHttpError, RateLimitedError } from "@sibylline-labs/hera/http";
import { createHeraLogger } from "@sibylline-labs/hera/logger";
import { RETAILER_FEED_MAX_AGE_MS, RETAILER_FEEDS } from "@open-fuel-finder/fuel-core";
import type { FeedIngestEnv } from "./env.ts";
import type { PollCursor } from "./ledger.ts";
import {
  pullRetailerFeed,
  pullStatutory,
  type FuelFinderCredentials,
  type PollFailure,
  type Pull,
  type UpstreamOptions,
} from "./upstream.ts";
import { publishStations, retireStations } from "./search-index.ts";
import { usNamespace } from "./us-namespace.ts";

export const SERVICE = "open-fuel-finder-feed-ingest";

const log = createHeraLogger({
  service: SERVICE,
  events: ["feed.recorded", "feed.indexed", "feed.index_failed", "feed.retired", "feed.failed", "feed.credentials_incomplete"] as const,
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

type SourcePull = Pull & {
  readonly isBaseline: boolean;
  readonly closed?: readonly string[];
  /** Set when the station list could not be read. */
  readonly listFailure?: PollFailure | null;
};

const pollSource = Effect.fn("FeedIngest.pollSource")(function* (
  env: FeedIngestEnv,
  source: string,
  pull: (cursor: PollCursor | null, nowMs: number) => Effect.Effect<SourcePull, PollFailure>,
) {
  const ledger = ledgerFor(env, source);
  const polledAtMs = yield* Clock.currentTimeMillis;
  const pulled = yield* pull(yield* ledger.cursor(), polledAtMs);

  const published = yield* Effect.result(publishStations(env.SEARCH_INDEX, pulled.stations, pulled.closed ?? []));
  if (Result.isSuccess(published)) yield* log.info("feed.indexed", { source, ...published.success });
  const indexFailure = pulled.listFailure ?? (Result.isFailure(published) ? published.failure : null);
  if (indexFailure !== null) yield* log.error("feed.index_failed", { source, code: failureCode(indexFailure) });

  // Events are recorded either way; holding the cursor makes the next poll re-read what search missed.
  const summary = yield* ledger.record({
    observations: pulled.observations,
    polledAtMs,
    isBaseline: pulled.isBaseline,
    holdCursor: indexFailure !== null,
  });
  yield* log.info("feed.recorded", { source, received: pulled.received, rejected: pulled.rejected, ...summary });
  return { isPublished: indexFailure === null };
});

/** Retirement runs on every poll, so a failure is logged and left to the next one. */
const retire = Effect.fn("FeedIngest.retire")(function* (env: FeedIngestEnv, lastSeenBeforeMs: number | null) {
  const outcome = yield* Effect.result(retireStations(env.SEARCH_INDEX, lastSeenBeforeMs));
  if (Result.isFailure(outcome)) {
    return yield* log.error("feed.index_failed", { source: "retire", code: failureCode(outcome.failure) });
  }
  yield* log.info("feed.retired", { removed: outcome.success.removed });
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
              return Effect.map(pullStatutory(credentials, start, options), (pull) => ({
                ...pull,
                isBaseline: start === null,
              }));
            }),
          },
        ];

  let recorded = 0;
  let isPublished = true;
  for (const { source, run } of polls) {
    const outcome = yield* Effect.result(run);
    if (Result.isSuccess(outcome)) {
      recorded += 1;
      isPublished &&= outcome.success.isPublished;
    } else yield* log.error("feed.failed", { source, code: failureCode(outcome.failure) });
  }
  // Open feeds age out, even when none answers. The statutory list replaces them only once it is in.
  if (typeof credentials === "string") {
    yield* retire(env, (yield* Clock.currentTimeMillis) - RETAILER_FEED_MAX_AGE_MS);
  } else if (recorded > 0 && isPublished) {
    yield* retire(env, null);
  }
  if (recorded === 0) return yield* HeraError.serviceUnavailable("No fuel price source could be ingested");
  return { polled: polls.length, recorded };
});
