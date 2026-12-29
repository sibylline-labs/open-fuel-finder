import { tenthsPpl } from "./money.ts";
import type { ForecourtStation, FuelGrade } from "./schema.ts";

/**
 * Real forecourts and pump prices copied from the retailers' own open feeds (see `RETAILER_FEEDS`),
 * so a fresh checkout has nationwide data with no credentials and no network.
 *
 * Prices are a snapshot: `priceLastUpdatedIso` is each feed's publish time, and a live poll of the
 * same feed replaces them under the same `nodeId`. No feed lists a site inside Belfast, so that
 * entry holds the three nearest towns.
 */
export type SeedCity = "cardiff" | "london" | "birmingham" | "manchester" | "edinburgh" | "belfast";

const PUBLISHED_AT = {
  asda: "2026-12-29T09:21:43.000Z",
  esso: "2026-12-29T00:05:15.000Z",
  sgn: "2026-12-29T13:31:48.000Z",
} as const;

type SeedPrices = Readonly<Partial<Record<FuelGrade, number>>>;

function site(
  feed: keyof typeof PUBLISHED_AT,
  siteId: string,
  brand: string,
  address: string,
  postcode: string,
  latitude: number,
  longitude: number,
  tenths: SeedPrices,
): ForecourtStation {
  return {
    nodeId: `${feed}:${siteId}`,
    tradingName: `${brand}, ${address}`,
    brand,
    postcode,
    latitude,
    longitude,
    isMotorway: false,
    isSupermarket: feed === "asda",
    prices: (Object.entries(tenths) as [FuelGrade, number][]).map(([fuelType, value]) => ({
      fuelType,
      priceTenthsPpl: tenthsPpl(value),
      priceLastUpdatedIso: PUBLISHED_AT[feed],
    })),
  };
}

export const UK_SEED_PACK_BY_CITY: Readonly<Record<SeedCity, readonly ForecourtStation[]>> = {
  cardiff: [
    site("asda", "gcjsxx3099sd", "Asda", "Ferry Road Retail Park, Cardiff", "CF11 0JR", 51.455816, -3.183209, { E10: 1437, B7_STANDARD: 1767 }),
    site("asda", "gcjtn5xk4hj1", "Asda", "Longwood Drive, Cardiff", "CF14 7EW", 51.525108, -3.244715, { E10: 1417, B7_STANDARD: 1757 }),
    site("asda", "gcjsyfpugnng", "Asda", "Capital Retail Park-Leckwith Road, Cardiff", "CF11 8AZ", 51.47199, -3.2072, { E10: 1427, B7_STANDARD: 1777 }),
    site("asda", "gcjsyr35yye5", "Asda", "Llantrisant Road, Cardiff", "CF5 2PW", 51.499149, -3.234903, { E10: 1479, E5: 1659, B7_STANDARD: 1839 }),
  ],
  london: [
    site("asda", "gcpvne36gtnz", "Asda", "112 Vallance Road, London", "E1 5BW", 51.522486, -0.063939, { E10: 1457, B7_STANDARD: 1787 }),
    site("asda", "gcpuuc8hv7zc", "Asda", "474-488 Wandsworth Road, London", "SW8 3LT", 51.469036, -0.142586, { E10: 1489, E5: 1669, B7_STANDARD: 1839 }),
    site("esso", "gcpv5u7mf88n", "ESSO", "Maida Vale, LONDON", "W9 1UP", 51.528243, -0.182197, { E10: 1509, E5: 1659, B7_STANDARD: 1839, B7_PREMIUM: 1999 }),
    site("esso", "gcpvjq4yqbjt", "ESSO", "219-227, CALEDONIAN RD, LONDON", "N1 0SL", 51.537939, -0.116776, { E10: 1489, E5: 1639, B7_STANDARD: 1809, B7_PREMIUM: 1949 }),
    site("sgn", "gcpvju9kj9kv", "TEXACO", "241 City Road, Islington, London", "EC1V 1JQ", 51.5293198, -0.0969179, { E10: 1499, E5: 1709, B7_STANDARD: 1799, B7_PREMIUM: 2009 }),
  ],
  birmingham: [
    site("asda", "gcqdsgr183jg", "Asda", "305 Corporation Street, Birmingham", "B4 7DT", 52.488816, -1.89097, { E10: 1599, E5: 1789, B7_STANDARD: 1899, B7_PREMIUM: 2089 }),
    site("asda", "gcqd6fyv9z95", "Asda", "51 Barnes Hill, Birmingham", "B29 5UP", 52.442849, -1.979179, { E10: 1457, B7_STANDARD: 1757 }),
    site("esso", "gcqdk5dhxyzf", "ESSO", "479 BRISTOL RD, BIRMINGHAM", "B29 6BA", 52.446793, -1.930504, { E10: 1479, E5: 1629, B7_STANDARD: 1779 }),
    site("sgn", "gcqdskhchnqz", "JET", "Icknield Street, Birmingham", "B18 5AU", 52.4928822, -1.9159035, { E10: 1459, E5: 1669, B7_STANDARD: 1779, B7_PREMIUM: 1989 }),
  ],
  manchester: [
    site("asda", "gcw2q069jsyn", "Asda", "ASDA Sportcity, Ashton New Road, Manchester", "M11 4BD", 53.484036, -2.195119, { E10: 1417, B7_STANDARD: 1767 }),
    site("asda", "gcw2hukcer48", "Asda", "100 Princess Road, Manchester", "M15 5AS", 53.461141, -2.245531, { E10: 1397, B7_STANDARD: 1757 }),
    site("esso", "gcw2jkmcrqbp", "ESSO", "257 UPPER BROOK STREET, MANCHESTER", "M13 0HL", 53.461098, -2.222017, { E10: 1429, E5: 1579, B7_STANDARD: 1779, B7_PREMIUM: 1919 }),
    site("sgn", "gcw2pn2mh7jw", "Essar", "1555-1571 Ashton Old Road, Openshaw, Manchester", "M11 1GR", 53.4727078, -2.152787, { E10: 1419, B7_STANDARD: 1759 }),
  ],
  edinburgh: [
    site("asda", "gcvwnj52htgj", "Asda", "3 New Mart Road, Edinburgh", "EH14 1RJ", 55.925904, -3.247354, { E10: 1457, B7_STANDARD: 1777 }),
    site("asda", "gcvy1r7gr66e", "Asda", "100 The Jewel, Brunstane, Edinburgh", "EH15 3AR", 55.938863, -3.101527, { E10: 1457, B7_STANDARD: 1777 }),
    site("asda", "gcvwrrjdmfxf", "Asda", "2 Sandpiper Drive, Edinburgh", "EH6 6QJ", 55.981559, -3.189525, { E10: 1457, B7_STANDARD: 1777 }),
    site("esso", "gcvy28ge0xe8", "ESSO", "Willowbrae Road, EDINBURGH", "EH8 7NG", 55.947058, -3.137257, { E10: 1489, E5: 1639, B7_STANDARD: 1789 }),
  ],
  belfast: [
    site("asda", "gceyw41jstg5", "Asda", "Ards Shopping Centre - Circular Road, Newtownards", "BT23 4EU", 54.59204, -5.71132, { E10: 1387, B7_STANDARD: 1697 }),
    site("asda", "gceyzn84ugbk", "Asda", "89-105 Main St, Bangor", "BT20 4SD", 54.660222, -5.668741, { E10: 1397, B7_STANDARD: 1707 }),
    site("asda", "gcexrrxsjt5h", "Asda", "Park Street, Ballyclare", "BT39 9DQ", 54.753845, -5.99897, { E10: 1387, B7_STANDARD: 1687 }),
  ],
};

export const UK_SEED_PACK: readonly ForecourtStation[] = Object.values(UK_SEED_PACK_BY_CITY).flat();
