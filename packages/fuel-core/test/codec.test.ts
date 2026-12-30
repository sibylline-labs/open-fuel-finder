import { describe, expect, test } from "bun:test";
import * as Result from "effect/Result";
import {
  afterPage,
  decodeFuelPricesPage,
  decodeStationsPage,
  encodeFuelPrices,
  joinForecourts,
  normaliseRetailerFeed,
  parsePumpPrice,
  RETAILER_FEEDS,
  tenthsPpl,
} from "../src/index.ts";

const NODE = "0028acef5f3afc41c7e7d56fb285a940dfb64d6fea01cb4accd79c148321112d";

const PRICES_PAGE = `[
  {"node_id":"${NODE}","public_phone_number":null,"trading_name":"FORECOURT 4","fuel_prices":[
    {"price":null,"fuel_type":"B10","price_last_updated":null},
    {"price":"0142.7000","fuel_type":"E10","price_last_updated":"2026-12-29T08:15:23","price_change_effective_timestamp":"2026-12-29T07:40:00"},
    {"price":123.9,"fuel_type":"B7_Standard","price_last_updated":"2026-02-17T16:00:00.000Z"},
    {"price":"0001.6990","fuel_type":"E5","price_last_updated":"2026-12-29T08:15:23"},
    {"price":"0142.7000","fuel_type":"LPG","price_last_updated":"2026-12-29T08:15:23"}]},
  {"node_id":"not-a-digest","trading_name":"X","fuel_prices":[]},
  {"trading_name":"no id"}
]`;

describe("UK Fuel Finder API v1.3 codec", () => {
  // admits: boundary-io: one page mixes every published wire variant with malformed records; a decoder that rejects the page, or reads a zone-less time as local, passes the type checker
  test("decodes each documented variant and counts malformed records without losing the page", () => {
    const page = Result.getOrThrow(decodeFuelPricesPage(JSON.parse(PRICES_PAGE)));
    expect(page.received).toBe(3);
    expect(page.rejected).toEqual({ "fuel-type": 1, "node-id": 1, "record-shape": 1 });
    expect(page.records).toHaveLength(1);
    expect(page.records[0]!.prices).toEqual([
      {
        fuelType: "E10",
        priceTenthsPpl: tenthsPpl(1427),
        reportedAtIso: "2026-12-29T08:15:23.000Z",
        pumpChangedAtIso: "2026-12-29T07:40:00.000Z",
      },
      {
        fuelType: "B7_STANDARD",
        priceTenthsPpl: tenthsPpl(1239),
        reportedAtIso: "2026-02-17T16:00:00.000Z",
        pumpChangedAtIso: null,
      },
      {
        fuelType: "E5",
        priceTenthsPpl: tenthsPpl(1699),
        reportedAtIso: "2026-12-29T08:15:23.000Z",
        pumpChangedAtIso: null,
      },
    ]);

    const encoded = page.records.map(encodeFuelPrices);
    expect(encoded[0]!.fuel_prices[0]!.price).toBe("0142.7000");
    expect(Result.getOrThrow(decodeFuelPricesPage(encoded)).records).toEqual(page.records);
  });

  // admits: algorithmic: the two resources join on node_id, and a closed forecourt must not surface with its last price
  test("joins stations to prices and leaves out closed forecourts", () => {
    const station = {
      node_id: NODE,
      trading_name: "TEST",
      brand_name: "TEST",
      temporary_closure: false,
      permanent_closure: null,
      is_motorway_service_station: true,
      is_supermarket_service_station: false,
      location: { postcode: "sl60aa", latitude: "51.5268585", longitude: "-0.7003610" },
    };
    const { records: prices } = Result.getOrThrow(decodeFuelPricesPage(JSON.parse(PRICES_PAGE)));
    const join = (wire: unknown) => joinForecourts(Result.getOrThrow(decodeStationsPage([wire])).records, prices);
    const [forecourt] = join(station);
    expect(forecourt).toMatchObject({ postcode: "SL6 0AA", latitude: 51.5268585, isMotorway: true });
    expect(forecourt!.prices).toHaveLength(3);
    expect(join({ ...station, temporary_closure: true })).toEqual([]);
  });

  // admits: algorithmic: digit-wise parsing has a pounds-versus-pence branch and must refuse the placeholder prices live feeds carry
  test.each([
    ["0142.7000", 1427],
    [142.7, 1427],
    [139, 1390],
    ["1.429", 1429],
    ["0001.4000", 1400],
    [1.4, 1400],
    [10, null],
    [999.9, null],
    ["", null],
    ["-142.7", null],
    [0, null],
  ])("reads pump price %p as %p tenths", (wire, tenths) => {
    expect(parsePumpPrice(wire)).toBe(tenths === null ? null : tenthsPpl(tenths));
  });

  // admits: algorithmic: reading an empty mid-pull page as the end silently truncates the national dataset
  test.each([
    [{ batch: 1, effectiveStartMs: null }, 500, "next"],
    [{ batch: 17, effectiveStartMs: null }, 212, "done"],
    [{ batch: 17, effectiveStartMs: null }, null, "done"],
    [{ batch: 11, effectiveStartMs: null }, 0, "retry"],
    [{ batch: 1, effectiveStartMs: null }, 0, "retry"],
    [{ batch: 1, effectiveStartMs: null }, null, "retry"],
    [{ batch: 1, effectiveStartMs: 0 }, 0, "done"],
    [{ batch: 1, effectiveStartMs: 0 }, null, "done"],
  ] as const)("after page %p with %p records: %p", (page, received, step) => {
    expect(afterPage(page, received)).toBe(step);
  });
});

/** Records copied from the live Asda feed, where these anomalies were observed. */
const ASDA_FEED = `{"last_updated": "29/12/2026 09:21:43", "stations": [
  {"site_id": "gcjsxx3099sd", "brand": "Asda", "address": "Ferry Road Retail Park, Cardiff", "postcode": "CF11 0JR", "location": {"latitude": 51.455816, "longitude": -3.183209}, "prices": {"E10": 143.7, "B7": 176.7}},
  {"site_id": "gcr5f3cm573y", "brand": "Asda", "address": "32 Shaw Lane, Leicester", "postcode": "LE67 9PU", "location": {"latitude": 52.700889, "longitude": -1.305641}, "prices": {"E10": 156.9, "E5": 999.9, "B7": 187.9, "SDV": 206.9}},
  {"site_id": "gcr3m8rsmk3h", "brand": "Asda", "address": "A45 East Bound Nene Valley Way, Northampton", "postcode": "NN3 5LU", "location": {"latitude": 52.255457, "longitude": -0.791979}, "prices": {"E10": 153.9, "E5": 172.9, "B7": 188.9}},
  {"site_id": "gcr3m8rsmk3h", "brand": "Asda", "address": "A45 Westbound, Nene Valley Way, Northampton", "postcode": "NN3 5LU", "location": {"latitude": 52.254547, "longitude": -0.794104}, "prices": {"E10": 143.9, "E5": 162.9, "B7": 185.9, "SDV": 204.9}}
]}`;

describe("interim retailer feed normaliser", () => {
  const asda = RETAILER_FEEDS[0];
  const normalise = (fetchedAt: string) =>
    Result.getOrThrow(normaliseRetailerFeed(asda, JSON.parse(ASDA_FEED), Date.parse(fetchedAt)));

  // admits: boundary-io: real payload anomalies (a placeholder price, one site_id on two carriageways) that would read as a bogus price and an endless 10p swing
  test("normalises a real payload, refusing placeholders and separating a shared site_id", () => {
    const snapshot = normalise("2026-12-29T10:00:00Z");
    expect(snapshot.rejected).toEqual({ price: 1 });
    expect(snapshot.stations.map((s) => s.nodeId)).toEqual([
      "asda:gcjsxx3099sd",
      "asda:gcr5f3cm573y",
      "asda:gcr3m8rsmk3h@52.255457,-0.791979",
      "asda:gcr3m8rsmk3h@52.254547,-0.794104",
    ]);
    expect(snapshot.stations[0]!.prices).toEqual([
      { fuelType: "E10", priceTenthsPpl: tenthsPpl(1437), priceLastUpdatedIso: "2026-12-29T09:21:43.000Z" },
      { fuelType: "B7_STANDARD", priceTenthsPpl: tenthsPpl(1767), priceLastUpdatedIso: "2026-12-29T09:21:43.000Z" },
    ]);
  });

  // admits: algorithmic: a publisher clock ahead of ours must not date a price in the future, and an abandoned feed still answers 200
  test("clamps a publish time ahead of the fetch and flags an abandoned feed", () => {
    expect(normalise("2026-12-29T03:00:00Z").publishedAtIso).toBe("2026-12-29T03:00:00.000Z");
    expect(normalise("2027-01-01T09:21:43Z").isStale).toBe(false);
    expect(normalise("2027-01-01T09:21:44Z").isStale).toBe(true);
  });
});

describe("closed forecourts", () => {
  // admits: a closed record with no readable location must still name itself, or search never removes it
  test.each([
    ["missing", undefined],
    ["null", null],
    ["blank", { postcode: "CF10 1EP", latitude: "", longitude: "" }],
  ])("keeps the id of a closed record whose location is %s", (_, location) => {
    const nodeId = "a".repeat(64);
    const wire = {
      node_id: nodeId,
      trading_name: "SHUT",
      permanent_closure: true,
      is_motorway_service_station: false,
      is_supermarket_service_station: false,
      location,
    };
    const page = Result.getOrThrow(decodeStationsPage([wire]));
    expect(page.records).toEqual([{ nodeId, isClosed: true }]);
    expect(joinForecourts(page.records, [{ nodeId, tradingName: "SHUT", prices: [] }])).toEqual([]);
    const open = Result.getOrThrow(decodeStationsPage([{ ...wire, permanent_closure: false }]));
    expect(open.records).toEqual([]);
  });
});
