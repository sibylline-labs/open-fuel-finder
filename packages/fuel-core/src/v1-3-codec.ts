import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { formatFuelFinderWire, parseFuelFinderPrice, type TenthsPpl } from "./money.ts";
import type { ForecourtStation, FuelGrade } from "./schema.ts";

/**
 * Pure codec for the UK Fuel Finder Information Recipient API v1.3.
 *
 * Published descriptions of the API differ on grade spelling (`B7_Standard` / `B7_STANDARD`),
 * zone-less versus `Z` timestamps, and string versus bare-number prices, so the decoder accepts
 * each documented variant and always produces one canonical form. Records decode one at a time:
 * a malformed forecourt is counted under a stable code and never rejects the 499 beside it.
 */
export const FUEL_FINDER_V1_3 = {
  origin: "https://www.fuel-finder.service.gov.uk",
  tokenPath: "/api/v1/oauth/generate_access_token",
  stationsPath: "/api/v1/pfs",
  pricesPath: "/api/v1/pfs/fuel-prices",
  scope: "fuelfinder.read",
  batchSize: 500,
} as const;

export type RejectCode =
  | "record-shape"
  | "node-id"
  | "fuel-type"
  | "price"
  | "timestamp"
  | "location"
  | "duplicate-site";

/** Rejected items by code. Codes only: a refused value is never echoed. */
export type RejectTally = Readonly<Partial<Record<RejectCode, number>>>;

export interface DecodedPage<A> {
  readonly records: readonly A[];
  /** Records in the page before any were refused; paging depends on this, not on `records.length`. */
  readonly received: number;
  readonly rejected: RejectTally;
}

/** The payload as a whole is not what the endpoint documents. */
export class CodecError extends Error {
  override readonly name = "CodecError";
  readonly code: "not-an-array" | "token-shape" | "feed-shape" | "feed-timestamp";
  constructor(code: CodecError["code"]) {
    super(`fuel payload refused: ${code}`);
    this.code = code;
  }
}

export interface RejectCounter {
  readonly add: (code: RejectCode) => void;
  readonly tally: () => RejectTally;
}

export function rejectCounter(): RejectCounter {
  const counts: Partial<Record<RejectCode, number>> = {};
  return {
    add: (code) => {
      counts[code] = (counts[code] ?? 0) + 1;
    },
    tally: () => ({ ...counts }),
  };
}

export interface PfsPrice {
  readonly fuelType: FuelGrade;
  readonly priceTenthsPpl: TenthsPpl;
  /** `price_last_updated`: when the trader reported the price. */
  readonly reportedAtIso: string;
  /** `price_change_effective_timestamp`: when the pump changed; null when the record omits it. */
  readonly pumpChangedAtIso: string | null;
}

export interface PfsPriceRecord {
  readonly nodeId: string;
  readonly tradingName: string;
  readonly prices: readonly PfsPrice[];
}

export interface PfsStationRecord {
  readonly nodeId: string;
  readonly tradingName: string;
  readonly brand: string;
  readonly postcode: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly isMotorway: boolean;
  readonly isSupermarket: boolean;
  readonly isClosed: boolean;
}

/** A closed forecourt whose location cannot be read: enough to take it out of search. */
export interface PfsClosedRecord {
  readonly nodeId: string;
  readonly isClosed: true;
  readonly latitude?: never;
}

const NODE_ID_RE = /^[0-9a-f]{64}$/;

/** v1.3 `node_id`: a lower-case hex SHA-256 digest. */
export function isStatutoryNodeId(value: string): boolean {
  return NODE_ID_RE.test(value);
}

const GRADES: ReadonlySet<string> = new Set<FuelGrade>(["E10", "E5", "B7_STANDARD", "B7_PREMIUM", "B10", "HVO"]);

export function parseFuelGrade(wire: string): FuelGrade | null {
  const upper = wire.trim().toUpperCase();
  return GRADES.has(upper) ? (upper as FuelGrade) : null;
}

/**
 * Reads a pump price as published into integer tenths of a penny, digit by digit.
 *
 * Some traders submit pounds per litre (`"1.429"`) where the field is pence. A single whole digit
 * cannot be a pence price, so its decimal point is moved two places in the text. A JSON number is
 * read through its shortest decimal form, never multiplied. Null means the value is not a plausible
 * UK pump price, which also catches the `10` and `999.9` placeholders seen in live feeds.
 */
export function parsePumpPrice(wire: string | number): TenthsPpl | null {
  const text = String(wire).trim();
  const pounds = /^0*(\d)\.(\d+)$/.exec(text);
  const pence = pounds ? `${pounds[1]}${pounds[2]!.padEnd(3, "0").slice(0, 2)}.${pounds[2]!.padEnd(3, "0").slice(2)}` : text;
  try {
    return parseFuelFinderPrice(pence);
  } catch {
    return null;
  }
}

/** Reads an API timestamp as canonical UTC ISO 8601. The API omits the zone; it documents UTC. */
export function parseFuelFinderTimestamp(wire: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(\.\d{1,3})?\d*(Z|[+-]\d{2}:\d{2})?$/.exec(wire.trim());
  if (!m) return null;
  const ms = Date.parse(`${m[1]}T${m[2]}${m[3] ?? ""}${m[4] ?? "Z"}`);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** Formats the `effective-start-timestamp` cursor: UTC `YYYY-MM-DD HH:MM:SS`. */
export function formatEffectiveStart(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 19).replace("T", " ");
}

export interface PageRequest {
  /** 1-based `batch-number`. */
  readonly batch: number;
  /** Set for an incremental pull, null for the full baseline. */
  readonly effectiveStartMs: number | null;
}

export function pageUrl(path: string, page: PageRequest): string {
  const url = new URL(path, FUEL_FINDER_V1_3.origin);
  url.searchParams.set("batch-number", String(page.batch));
  if (page.effectiveStartMs !== null) {
    url.searchParams.set("effective-start-timestamp", formatEffectiveStart(page.effectiveStartMs));
  }
  return url.href;
}

export type PageStep = "next" | "done" | "retry";

/**
 * What to do after a page. `received` is null for a 404, the API's answer past the last batch.
 *
 * An empty 200 is only an answer on the first page of an incremental pull ("nothing changed").
 * Anywhere else it is a known upstream fault: read as the end, it silently truncates the pull.
 */
export function afterPage(page: PageRequest, received: number | null): PageStep {
  const mayBeEmpty = page.batch === 1 && page.effectiveStartMs !== null;
  if (received === null) return page.batch > 1 || mayBeEmpty ? "done" : "retry";
  if (received === 0) return mayBeEmpty ? "done" : "retry";
  return received < FUEL_FINDER_V1_3.batchSize ? "done" : "next";
}

const NullishString = Schema.optionalKey(Schema.NullOr(Schema.String));
const WireDecimal = Schema.Union([Schema.String, Schema.Finite]);

const PriceEntryWire = Schema.Struct({
  fuel_type: Schema.String,
  price: Schema.optionalKey(Schema.NullOr(WireDecimal)),
  price_last_updated: NullishString,
  price_change_effective_timestamp: NullishString,
});

const PriceRecordWire = Schema.Struct({
  node_id: Schema.String,
  trading_name: NullishString,
  fuel_prices: Schema.Array(Schema.Unknown),
});

const StationRecordWire = Schema.Struct({
  node_id: Schema.String,
  trading_name: Schema.String,
  brand_name: NullishString,
  temporary_closure: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  permanent_closure: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  is_motorway_service_station: Schema.Boolean,
  is_supermarket_service_station: Schema.Boolean,
  location: Schema.optionalKey(Schema.Unknown),
});
const LocationWire = Schema.Struct({ postcode: Schema.String, latitude: WireDecimal, longitude: WireDecimal });

const decodePriceEntry = Schema.decodeUnknownResult(PriceEntryWire);
const decodePriceRecord = Schema.decodeUnknownResult(PriceRecordWire);
const decodeStationRecord = Schema.decodeUnknownResult(StationRecordWire);
const decodeLocation = Schema.decodeUnknownResult(LocationWire);

export interface UkPosition {
  readonly latitude: number;
  readonly longitude: number;
}

/** Reads a coordinate pair, refusing blanks, swapped pairs and anywhere outside the United Kingdom. */
export function parseUkPosition(latitude: string | number, longitude: string | number): UkPosition | null {
  const lat = coordinate(latitude);
  const lon = coordinate(longitude);
  if (lat === null || lon === null) return null;
  return lat >= 49.8 && lat <= 61 && lon >= -8.7 && lon <= 2 ? { latitude: lat, longitude: lon } : null;
}

function coordinate(wire: string | number): number | null {
  if (typeof wire === "number") return wire;
  return /^\s*-?\d+(\.\d+)?\s*$/.test(wire) ? Number(wire) : null;
}

export function normalisePostcode(wire: string): string {
  const compact = wire.replace(/\s+/g, "").toUpperCase();
  return compact.length > 3 ? `${compact.slice(0, -3)} ${compact.slice(-3)}` : compact;
}

function decodePage<A>(
  body: unknown,
  decodeRecord: (record: unknown, rejects: RejectCounter) => A | null,
): Result.Result<DecodedPage<A>, CodecError> {
  if (!Array.isArray(body)) return Result.fail(new CodecError("not-an-array"));
  const rejects = rejectCounter();
  const records: A[] = [];
  for (const item of body as readonly unknown[]) {
    const record = decodeRecord(item, rejects);
    if (record !== null) records.push(record);
  }
  return Result.succeed({ records, received: body.length, rejected: rejects.tally() });
}

function decodePrice(item: unknown, rejects: RejectCounter): PfsPrice | null {
  const decoded = decodePriceEntry(item);
  if (Result.isFailure(decoded)) {
    rejects.add("record-shape");
    return null;
  }
  const wire = decoded.success;
  // A grade the forecourt is registered for but has not priced yet: absent, not malformed.
  if (wire.price === null || wire.price === undefined) return null;
  const fuelType = parseFuelGrade(wire.fuel_type);
  if (fuelType === null) {
    rejects.add("fuel-type");
    return null;
  }
  const priceTenthsPpl = parsePumpPrice(wire.price);
  if (priceTenthsPpl === null) {
    rejects.add("price");
    return null;
  }
  const reportedAtIso = parseFuelFinderTimestamp(wire.price_last_updated ?? "");
  if (reportedAtIso === null) {
    rejects.add("timestamp");
    return null;
  }
  return {
    fuelType,
    priceTenthsPpl,
    reportedAtIso,
    pumpChangedAtIso: parseFuelFinderTimestamp(wire.price_change_effective_timestamp ?? ""),
  };
}

/** Decodes one `/api/v1/pfs/fuel-prices` batch. */
export function decodeFuelPricesPage(body: unknown): Result.Result<DecodedPage<PfsPriceRecord>, CodecError> {
  return decodePage(body, (item, rejects) => {
    const decoded = decodePriceRecord(item);
    if (Result.isFailure(decoded)) {
      rejects.add("record-shape");
      return null;
    }
    const wire = decoded.success;
    if (!isStatutoryNodeId(wire.node_id)) {
      rejects.add("node-id");
      return null;
    }
    const prices = wire.fuel_prices.map((p) => decodePrice(p, rejects)).filter((p) => p !== null);
    return { nodeId: wire.node_id, tradingName: wire.trading_name ?? "", prices };
  });
}

/** Decodes one `/api/v1/pfs` batch. */
export function decodeStationsPage(
  body: unknown,
): Result.Result<DecodedPage<PfsStationRecord | PfsClosedRecord>, CodecError> {
  return decodePage(body, (item, rejects) => {
    const decoded = decodeStationRecord(item);
    if (Result.isFailure(decoded)) {
      rejects.add("record-shape");
      return null;
    }
    const wire = decoded.success;
    if (!isStatutoryNodeId(wire.node_id)) {
      rejects.add("node-id");
      return null;
    }
    const isClosed = wire.temporary_closure === true || wire.permanent_closure === true;
    const location = decodeLocation(wire.location);
    const position = Result.isSuccess(location)
      ? parseUkPosition(location.success.latitude, location.success.longitude)
      : null;
    if (Result.isFailure(location) || position === null) {
      if (isClosed) return { nodeId: wire.node_id, isClosed };
      rejects.add(Result.isFailure(location) ? "record-shape" : "location");
      return null;
    }
    return {
      nodeId: wire.node_id,
      tradingName: wire.trading_name,
      brand: wire.brand_name ?? wire.trading_name,
      postcode: normalisePostcode(location.success.postcode),
      ...position,
      isMotorway: wire.is_motorway_service_station,
      isSupermarket: wire.is_supermarket_service_station,
      isClosed,
    };
  });
}

/** Joins the two v1.3 resources on `node_id`, leaving out closed forecourts and any with no current price. */
export function joinForecourts(
  stations: readonly (PfsStationRecord | PfsClosedRecord)[],
  prices: readonly PfsPriceRecord[],
): readonly ForecourtStation[] {
  const byNode = new Map(prices.map((record) => [record.nodeId, record.prices]));
  return stations.flatMap((record) => {
    if (record.latitude === undefined) return [];
    const { isClosed, ...station } = record;
    const quotes = byNode.get(station.nodeId) ?? [];
    if (isClosed || quotes.length === 0) return [];
    return [
      {
        ...station,
        prices: quotes.map(({ fuelType, priceTenthsPpl, reportedAtIso }) => ({
          fuelType,
          priceTenthsPpl,
          priceLastUpdatedIso: reportedAtIso,
        })),
      },
    ];
  });
}

/** Encodes a price record as v1.3 serves it: `"0142.7000"` prices, upper-case grades, UTC timestamps. */
export function encodeFuelPrices(record: PfsPriceRecord) {
  return {
    node_id: record.nodeId,
    trading_name: record.tradingName,
    fuel_prices: record.prices.map((p) => ({
      fuel_type: p.fuelType,
      price: formatFuelFinderWire(p.priceTenthsPpl),
      price_last_updated: p.reportedAtIso,
      price_change_effective_timestamp: p.pumpChangedAtIso,
    })),
  };
}

const TokenWire = Schema.Struct({
  data: Schema.Struct({ access_token: Schema.NonEmptyString }),
});
const decodeTokenWire = Schema.decodeUnknownResult(TokenWire);

/** Reads the bearer from a token reply. The API nests it under `data`, unlike RFC 6749. */
export function decodeAccessToken(body: unknown): Result.Result<string, CodecError> {
  const decoded = decodeTokenWire(body);
  return Result.isSuccess(decoded)
    ? Result.succeed(decoded.success.data.access_token)
    : Result.fail(new CodecError("token-shape"));
}
