/** What the gateway's `/v1/fuel` routes answer, as far as the pages use it. Browser code imports types only. */
import * as Schema from "effect/Schema";

const Pence = Schema.Int;
const Tenths = Schema.Int;

const Stop = Schema.Struct({
  nodeId: Schema.String,
  tradingName: Schema.String,
  brand: Schema.String,
  postcode: Schema.String,
  isMotorway: Schema.Boolean,
  isSupermarket: Schema.Boolean,
  priceTenthsPpl: Tenths,
  priceLastUpdatedIso: Schema.String,
  driveMetres: Schema.Int,
  fillPence: Pence,
  drivePence: Pence,
  totalPence: Pence,
  pumpSavingPence: Pence,
  netSavingPence: Pence,
  falseEconomy: Schema.Boolean,
});
export type Stop = typeof Stop.Type;

const ranking = {
  stationsFound: Schema.Int,
  baseline: Schema.NullOr(Stop),
  stations: Schema.Array(Stop),
  attribution: Schema.optionalKey(Schema.String),
};
/** Pumps near a place or along a journey, cheapest first once the drive is counted. */
export const Ranking = Schema.Struct(ranking);
/** @pragma:obj srn:obj:fuel/ranking#received (entry) */
export type Ranking = typeof Ranking.Type;

const Segment = Schema.Struct({ stations: Schema.Int, medianTenthsPpl: Schema.NullOr(Tenths) });
const spread = {
  all: Segment,
  motorway: Segment,
  supermarket: Segment,
  spreadTenthsPpl: Schema.NullOr(Tenths),
  spreadPencePerFill: Schema.NullOr(Pence),
};
export const Spreads = Schema.Struct({
  fuel: Schema.String,
  litres: Schema.Int,
  uk: Schema.Struct(spread),
  regions: Schema.Array(Schema.Struct({ region: Schema.String, ...spread })),
});
/** @pragma:obj srn:obj:fuel/spreads#received (entry) */
export type Spreads = typeof Spreads.Type;
export type Spread = Spreads["uk"];
