import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { ForecourtPriceEntry, ForecourtStation, FuelGrade } from "./schema.ts";
import {
  CodecError,
  normalisePostcode,
  parsePumpPrice,
  parseUkPosition,
  rejectCounter,
  type RejectCounter,
  type RejectTally,
} from "./v1-3-codec.ts";

/**
 * Normaliser for the open JSON feeds UK retailers publish under the CMA interim road-fuel scheme.
 * They need no credentials, so they are what a deployment without Fuel Finder credentials reads.
 */
export interface RetailerFeed {
  readonly id: string;
  readonly publisher: string;
  readonly url: string;
  readonly isSupermarket: boolean;
}

/** Feeds that answer without credentials and republish at least daily. */
export const RETAILER_FEEDS = [
  { id: "asda", publisher: "Asda", url: "https://storelocator.asda.com/fuel_prices_data.json", isSupermarket: true },
  { id: "esso", publisher: "Esso", url: "https://fuelprices.esso.co.uk/latestdata.json", isSupermarket: false },
  {
    id: "sgn",
    publisher: "SGN Retail",
    url: "https://www.sgnretail.uk/files/data/SGN_daily_fuel_prices.json",
    isSupermarket: false,
  },
] as const satisfies readonly RetailerFeed[];

/** Open-feed ids are `<feed>:<site_id>`; a statutory `node_id` is bare hex. */
export function isOpenFeedNodeId(nodeId: string): boolean {
  return nodeId.includes(":");
}

/** An abandoned feed keeps answering 200 with months-old prices, so age is checked, not status. */
export const RETAILER_FEED_MAX_AGE_MS = 72 * 60 * 60 * 1000;

export interface RetailerSnapshot {
  readonly feedId: string;
  readonly publishedAtIso: string;
  readonly isStale: boolean;
  readonly stations: readonly ForecourtStation[];
  readonly received: number;
  readonly rejected: RejectTally;
}

const FeedWire = Schema.Struct({ last_updated: Schema.String, stations: Schema.Array(Schema.Unknown) });
const Coordinate = Schema.Union([Schema.Finite, Schema.String]);
const SiteWire = Schema.Struct({
  site_id: Schema.NonEmptyString,
  brand: Schema.String,
  address: Schema.String,
  postcode: Schema.String,
  location: Schema.Struct({ latitude: Coordinate, longitude: Coordinate }),
  prices: Schema.Record(Schema.String, Schema.Unknown),
});
type SiteWire = typeof SiteWire.Type;

const decodeFeed = Schema.decodeUnknownResult(FeedWire);
const decodeSite = Schema.decodeUnknownResult(SiteWire);

/** The interim scheme's four grades; `B7` is standard diesel and `SDV` super diesel. */
const INTERIM_GRADES: Readonly<Record<string, FuelGrade>> = {
  E10: "E10",
  E5: "E5",
  B7: "B7_STANDARD",
  SDV: "B7_PREMIUM",
};

/** Reads `DD/MM/YYYY HH:MM:SS`. The scheme states no zone; UTC is assumed. */
function parsePublishedAt(wire: string): number | null {
  const m = /^\s*(\d{2})\/(\d{2})\/(\d{4}) (\d{2}:\d{2}:\d{2})\s*$/.exec(wire);
  if (!m) return null;
  const ms = Date.parse(`${m[3]}-${m[2]}-${m[1]}T${m[4]}Z`);
  return Number.isNaN(ms) ? null : ms;
}

function normalisePrices(site: SiteWire, publishedAtIso: string, rejects: RejectCounter): ForecourtPriceEntry[] {
  const entries: ForecourtPriceEntry[] = [];
  for (const [key, value] of Object.entries(site.prices)) {
    if (value === null) continue;
    const fuelType = Object.hasOwn(INTERIM_GRADES, key) ? INTERIM_GRADES[key] : undefined;
    if (fuelType === undefined) {
      rejects.add("fuel-type");
      continue;
    }
    const price = typeof value === "number" || typeof value === "string" ? parsePumpPrice(value) : null;
    if (price === null) {
      rejects.add("price");
      continue;
    }
    entries.push({ fuelType, priceTenthsPpl: price, priceLastUpdatedIso: publishedAtIso });
  }
  return entries;
}

/**
 * Normalises one interim feed payload.
 *
 * `nodeId` is `<feed>:<site_id>`, which can never be mistaken for a statutory SHA-256 `node_id`.
 * A `site_id` shared by two forecourts (the two sides of a dual carriageway, for example) is
 * qualified with its coordinates, so their prices are not read as one station swinging.
 * Some publishers' clocks run hours ahead, so a publish time after `fetchedAtMs` is clamped to it.
 */
export function normaliseRetailerFeed(
  feed: RetailerFeed,
  body: unknown,
  fetchedAtMs: number,
): Result.Result<RetailerSnapshot, CodecError> {
  const decoded = decodeFeed(body);
  if (Result.isFailure(decoded)) return Result.fail(new CodecError("feed-shape"));
  const published = parsePublishedAt(decoded.success.last_updated);
  if (published === null) return Result.fail(new CodecError("feed-timestamp"));
  const publishedAtMs = Math.min(published, fetchedAtMs);
  const publishedAtIso = new Date(publishedAtMs).toISOString();

  const rejects = rejectCounter();
  const sites: SiteWire[] = [];
  const uses = new Map<string, number>();
  for (const item of decoded.success.stations) {
    const site = decodeSite(item);
    if (Result.isFailure(site)) {
      rejects.add("record-shape");
      continue;
    }
    sites.push(site.success);
    uses.set(site.success.site_id, (uses.get(site.success.site_id) ?? 0) + 1);
  }

  const stations = new Map<string, ForecourtStation>();
  for (const site of sites) {
    const position = parseUkPosition(site.location.latitude, site.location.longitude);
    if (position === null) {
      rejects.add("location");
      continue;
    }
    const base = `${feed.id}:${site.site_id}`;
    const nodeId = uses.get(site.site_id) === 1 ? base : `${base}@${position.latitude},${position.longitude}`;
    if (stations.has(nodeId)) {
      rejects.add("duplicate-site");
      continue;
    }
    const prices = normalisePrices(site, publishedAtIso, rejects);
    if (prices.length === 0) continue;
    const brand = site.brand.trim();
    stations.set(nodeId, {
      nodeId,
      tradingName: `${brand}, ${site.address.replace(/\s+/g, " ").trim()}`,
      brand,
      postcode: normalisePostcode(site.postcode),
      ...position,
      // The interim schema has no motorway flag.
      isMotorway: false,
      isSupermarket: feed.isSupermarket,
      prices,
    });
  }

  return Result.succeed({
    feedId: feed.id,
    publishedAtIso,
    isStale: fetchedAtMs - publishedAtMs > RETAILER_FEED_MAX_AGE_MS,
    stations: [...stations.values()],
    received: decoded.success.stations.length,
    rejected: rejects.tally(),
  });
}
