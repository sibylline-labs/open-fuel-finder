import * as Clock from "effect/Clock";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { HeraHttp, HeraHttpError, type RateLimitedError } from "@sibylline-labs/hera/http";
import { defineClient } from "@sibylline-labs/hera/v1/descriptors";
import {
  afterPage,
  CodecError,
  decodeAccessToken,
  decodeFuelPricesPage,
  decodeStationsPage,
  joinForecourts,
  FUEL_FINDER_V1_3,
  normaliseRetailerFeed,
  pageUrl,
  type DecodedPage,
  type ForecourtStation,
  type PageRequest,
  type PfsPriceRecord,
  type PfsStationRecord,
  type RejectTally,
  type RetailerFeed,
} from "@open-fuel-finder/fuel-core";
import type { PriceObservation } from "./events.ts";

export const fuelFinderVendorClient = defineClient({
  to: "srn:res:desnz/service/fuel-finder",
  via: "https",
});

export const retailerFeedsClient = defineClient({
  to: "srn:res:cma/service/interim-road-fuel-feeds",
  via: "https",
});

export interface UpstreamOptions {
  readonly fetch?: typeof globalThis.fetch | undefined;
  /** Gap between statutory requests. The API allows 30 a minute and none in parallel. */
  readonly requestGapMs?: number | undefined;
}

export interface FuelFinderCredentials {
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted<string>;
}

/** An upstream answered, but not with something a poll may record. */
export class UpstreamError extends Data.TaggedError("UpstreamError")<{
  readonly code: "empty-page" | "page-limit" | "feed-stale";
}> {}

export type PollFailure = HeraHttpError | RateLimitedError | CodecError | UpstreamError;

export interface Pull {
  readonly observations: readonly PriceObservation[];
  readonly received: number;
  readonly rejected: RejectTally;
  /** The forecourts to make searchable, each with the prices this pull saw. */
  readonly stations: readonly ForecourtStation[];
}

const DEFAULT_REQUEST_GAP_MS = 2_100;
const TIMEOUT_MS = 30_000;
const MAX_FEED_BYTES = 4 * 1024 * 1024;
/** About four times the batches the UK needs: a bound on a pager that never ends. */
const MAX_BATCHES = 64;

const getJson = (url: string, options: UpstreamOptions, bearer?: Redacted.Redacted<string>) =>
  Effect.map(
    HeraHttp.get(url, {
      schema: Schema.Unknown,
      headers: { accept: "application/json", authorization: bearer },
      timeoutMs: TIMEOUT_MS,
      maxBytes: MAX_FEED_BYTES,
      redirect: "refuse",
      fetch: options.fetch,
    }),
    (reply) => reply.data,
  );

const isTransient = (error: PollFailure): boolean =>
  error instanceof HeraHttpError
    ? error.reason === "Timeout" || error.reason === "NetworkError" || (error.status ?? 0) >= 500
    : error instanceof UpstreamError && error.code === "empty-page";

/** Reads one retailer feed. A feed its publisher has abandoned fails, rather than posing as current. */
export const pullRetailerFeed = Effect.fn("FeedIngest.pullRetailerFeed")(function* (
  feed: RetailerFeed,
  options: UpstreamOptions,
): Effect.fn.Return<Pull, PollFailure> {
  const body = yield* getJson(feed.url, options);
  const snapshot = yield* Effect.fromResult(normaliseRetailerFeed(feed, body, yield* Clock.currentTimeMillis));
  if (snapshot.isStale) return yield* new UpstreamError({ code: "feed-stale" });
  return {
    received: snapshot.received,
    rejected: snapshot.rejected,
    stations: snapshot.stations,
    observations: snapshot.stations.flatMap((station) =>
      station.prices.map((price) => ({
        nodeId: station.nodeId,
        fuelType: price.fuelType,
        priceTenthsPpl: price.priceTenthsPpl,
        reportedAtMs: Date.parse(price.priceLastUpdatedIso),
        pumpChangedAtMs: null,
      })),
    ),
  };
});

const requestToken = (credentials: FuelFinderCredentials, options: UpstreamOptions) =>
  HeraHttp.post(new URL(FUEL_FINDER_V1_3.tokenPath, FUEL_FINDER_V1_3.origin).href, {
    schema: Schema.Unknown,
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: credentials.clientId,
      client_secret: Redacted.value(credentials.clientSecret),
      scope: FUEL_FINDER_V1_3.scope,
    }).toString(),
    timeoutMs: TIMEOUT_MS,
    redirect: "refuse",
    fetch: options.fetch,
  }).pipe(
    Effect.flatMap((reply) => Effect.fromResult(decodeAccessToken(reply.data))),
    Effect.map((token) => Redacted.make(`Bearer ${token}`)),
  );

const toObservations = (record: PfsPriceRecord): readonly PriceObservation[] =>
  record.prices.map((price) => ({
    nodeId: record.nodeId,
    fuelType: price.fuelType,
    priceTenthsPpl: price.priceTenthsPpl,
    reportedAtMs: Date.parse(price.reportedAtIso),
    pumpChangedAtMs: price.pumpChangedAtIso === null ? null : Date.parse(price.pumpChangedAtIso),
  }));

/**
 * Reads every batch of one statutory resource, one request at a time.
 *
 * All or nothing: a pull that cannot reach its last batch fails.
 */
const pullPages = Effect.fn("FeedIngest.pullPages")(function* <A>(
  path: string,
  decode: (body: unknown) => Result.Result<DecodedPage<A>, CodecError>,
  bearer: Redacted.Redacted<string>,
  effectiveStartMs: number | null,
  options: UpstreamOptions,
): Effect.fn.Return<DecodedPage<A>, PollFailure> {
  const gapMs = options.requestGapMs ?? DEFAULT_REQUEST_GAP_MS;
  const records: A[] = [];
  const rejected: Record<string, number> = {};
  let received = 0;

  for (let batch = 1; batch <= MAX_BATCHES; batch += 1) {
    const request: PageRequest = { batch, effectiveStartMs };
    const { page, step } = yield* Effect.sleep(gapMs).pipe(
      Effect.andThen(getJson(pageUrl(path, request), options, bearer)),
      Effect.flatMap((body) => Effect.fromResult(decode(body))),
      Effect.catchIf(
        (error) => error instanceof HeraHttpError && error.status === 404,
        () => Effect.succeed(null),
      ),
      Effect.flatMap((decoded) => {
        const next = afterPage(request, decoded === null ? null : decoded.received);
        return next === "retry"
          ? Effect.fail(new UpstreamError({ code: "empty-page" }))
          : Effect.succeed({ page: decoded, step: next });
      }),
      Effect.retry({ times: 2, while: isTransient, schedule: Schedule.spaced(gapMs) }),
    );
    if (page !== null) {
      received += page.received;
      records.push(...page.records);
      for (const [code, count] of Object.entries(page.rejected)) rejected[code] = (rejected[code] ?? 0) + count;
    }
    if (step === "done") return { records, received, rejected };
  }
  return yield* new UpstreamError({ code: "page-limit" });
});

/** The statutory station list, which is what says where a forecourt is and whether it has closed. */
export interface StationList {
  readonly stations: readonly PfsStationRecord[];
  readonly prices: readonly PfsPriceRecord[];
}

/**
 * Pulls statutory prices, then the full station list.
 *
 * A failed price pull fails the poll and leaves the cursor where it was. A failed station list does
 * not: `list` is null and the prices are still recorded.
 */
export const pullStatutory = Effect.fn("FeedIngest.pullStatutory")(function* (
  credentials: FuelFinderCredentials,
  effectiveStartMs: number | null,
  options: UpstreamOptions,
): Effect.fn.Return<
  Omit<Pull, "stations"> & { readonly stations: readonly ForecourtStation[]; readonly closed: readonly string[]; readonly listFailure: PollFailure | null },
  PollFailure
> {
  const bearer = yield* requestToken(credentials, options);
  const prices = yield* pullPages(
    FUEL_FINDER_V1_3.pricesPath,
    decodeFuelPricesPage,
    bearer,
    effectiveStartMs,
    options,
  );
  const list = yield* Effect.result(
    pullPages(FUEL_FINDER_V1_3.stationsPath, decodeStationsPage, bearer, null, options),
  );
  const stations = Result.isSuccess(list) ? list.success.records : [];
  return {
    observations: prices.records.flatMap(toObservations),
    received: prices.received,
    rejected: prices.rejected,
    stations: joinForecourts(stations, prices.records),
    closed: stations.filter((station) => station.isClosed).map((station) => station.nodeId),
    listFailure: Result.isFailure(list) ? list.failure : null,
  };
});
