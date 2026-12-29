import { describe, expect, test } from "bun:test";
import {
  driveCostPence,
  findPostcodeDistrict,
  haversineMetres,
  metresFromRoute,
  milesToMetres,
  pence,
  rankFuelStops,
  summariseSpread,
  tenthsPpl,
  tileOf,
  tilesAlong,
  tilesWithin,
  type GeoPoint,
} from "../src/index.ts";

const MPG_40 = { unit: "mpg", tenths: 400 } as const;

/** A grid of points about 2 km apart around both places. */
function* grid(a: GeoPoint, b: GeoPoint): Generator<GeoPoint> {
  const south = Math.min(a.latitude, b.latitude) - 0.6;
  const west = Math.min(a.longitude, b.longitude) - 1.2;
  for (let latitude = south; latitude < Math.max(a.latitude, b.latitude) + 0.6; latitude += 0.02) {
    for (let longitude = west; longitude < Math.max(a.longitude, b.longitude) + 1.2; longitude += 0.03) {
      yield { latitude, longitude };
    }
  }
}

const sample = (segment: "motorway" | "supermarket" | "other", ppl: number) => ({
  segment,
  priceTenthsPpl: tenthsPpl(ppl),
});

describe("detour-adjusted savings", () => {
  // admits: algorithmic: a pump 2p/L cheaper but 4 miles further each way must rank below the closer one.
  test("ranks a cheaper pump below the closer one when the drive burns more than it saves", () => {
    const ranked = rankFuelStops(
      [
        { station: "far", priceTenthsPpl: tenthsPpl(1407), driveMetres: milesToMetres(8) },
        { station: "near", priceTenthsPpl: tenthsPpl(1427), driveMetres: 0 },
      ],
      { litres: 35, economy: MPG_40 },
    );
    expect(ranked?.stops.map(({ station }) => station)).toEqual(["near", "far"]);
    expect(ranked?.baseline.station).toBe("near");
    expect(ranked?.stops[1]).toMatchObject({
      pumpSavingPence: 70,
      drivePence: 128,
      netSavingPence: -58,
      falseEconomy: true,
    });
  });

  // admits: algorithmic: the same price gap must win once the tank or the distance makes it worth driving.
  test("ranks the cheaper pump first when the saving outlasts the drive", () => {
    const ranked = rankFuelStops(
      [
        { station: "near", priceTenthsPpl: tenthsPpl(1427), driveMetres: milesToMetres(1) },
        { station: "far", priceTenthsPpl: tenthsPpl(1377), driveMetres: milesToMetres(4) },
      ],
      { litres: 55, economy: MPG_40 },
    );
    expect(ranked?.stops[0]).toMatchObject({ station: "far", netSavingPence: 229, falseEconomy: false });
  });

  // admits: algorithmic: the unit conversions are exact ratios, and a part-penny rounds up in both units.
  test("prices the fuel burned in mpg and in L/100km", () => {
    // 100 km at 5.0 L/100km is 5 litres.
    expect(driveCostPence(100_000, tenthsPpl(1400), { unit: "l/100km", tenths: 50 })).toBe(pence(700));
    expect(driveCostPence(100_001, tenthsPpl(1400), { unit: "l/100km", tenths: 50 })).toBe(pence(701));
    // 40 miles at 40 mpg is one gallon: 4.54609 L at 142.7p is 648.727p.
    expect(driveCostPence(milesToMetres(40), tenthsPpl(1427), MPG_40)).toBe(pence(649));
  });
});

describe("tile cover", () => {
  const london: GeoPoint = { latitude: 51.5, longitude: -0.12 };
  const edinburgh: GeoPoint = { latitude: 55.95, longitude: -3.19 };
  const shetland: GeoPoint = { latitude: 60.4, longitude: -1.2 };

  // admits: algorithmic: a tile missed by the cover silently hides its stations; checked against brute force.
  test("reads every tile a search circle or a route corridor touches", () => {
    const radius = milesToMetres(25);
    for (const centre of [london, shetland]) {
      const tiles = new Set(tilesWithin(centre, radius));
      for (const point of grid(centre, centre)) {
        if (haversineMetres(centre, point) <= radius) expect(tiles).toContain(tileOf(point));
      }
    }
    // Narrow, so a gap between the circles along the line would show.
    const corridor = milesToMetres(1);
    const tiles = new Set(tilesAlong(london, edinburgh, corridor));
    for (const point of grid(london, edinburgh)) {
      if (metresFromRoute(point, london, edinburgh) <= corridor) expect(tiles).toContain(tileOf(point));
    }
  });

  // admits: algorithmic: the cross-track formula must clamp to the ends instead of the infinite line.
  test("measures from the ends of a route when a point is beyond them", () => {
    const beyond = { latitude: 51.4, longitude: -0.06 };
    expect(metresFromRoute(beyond, london, edinburgh)).toBe(haversineMetres(beyond, london));
    expect(metresFromRoute(beyond, edinburgh, london)).toBe(haversineMetres(beyond, london));
    const halfway = { latitude: 53.74, longitude: -1.58 };
    expect(metresFromRoute(halfway, london, edinburgh)).toBeLessThan(3_000);
  });
});

describe("postcode districts", () => {
  // admits: algorithmic: the outward code is ambiguous without a space (M1 1AE, CF10 1EP, W1A 1AA).
  test.each([
    ["CF10 1EP", "CF10", "wales"],
    ["m11ae", "M1", "north-west"],
    ["W1A 1AA", "W1A", "london"],
    ["BT1", "BT1", "northern-ireland"],
    ["SY23 3AH", "SY23", "wales"],
  ])("finds the district of %s", (postcode, district, region) => {
    expect(findPostcodeDistrict(postcode)).toMatchObject({ district, region });
  });

  // admits: algorithmic: an unknown district must not fall back to a neighbour or a prefix match.
  test("answers null for a postcode outside the UK or not in use", () => {
    for (const text of ["JE2 3QA", "ZZ99 9ZZ", "CF", ""]) expect(findPostcodeDistrict(text)).toBeNull();
  });
});

describe("motorway against supermarket", () => {
  // admits: algorithmic: even counts average the middle two in whole tenths, and an empty side is null, not zero.
  test("takes medians and the spread over a fill", () => {
    const samples = [
      sample("motorway", 1699),
      sample("motorway", 1720),
      sample("supermarket", 1389),
      sample("supermarket", 1379),
      sample("supermarket", 1999),
      sample("other", 1429),
    ];
    expect(summariseSpread(samples, 55)).toMatchObject({
      all: { stations: 6, medianTenthsPpl: 1564 },
      motorway: { stations: 2, medianTenthsPpl: 1710 },
      supermarket: { stations: 3, medianTenthsPpl: 1389 },
      spreadTenthsPpl: 321,
      spreadPencePerFill: 1765,
    });
    expect(summariseSpread(samples.slice(2), 55)).toMatchObject({
      motorway: { stations: 0, medianTenthsPpl: null },
      spreadTenthsPpl: null,
      spreadPencePerFill: null,
    });
  });
});
