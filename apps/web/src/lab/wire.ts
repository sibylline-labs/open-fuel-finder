/** Reads a v1.3 `/api/v1/pfs/fuel-prices` page the way the ingest Worker does. */
import * as Result from "effect/Result";
import { decodeFuelPricesPage, type PfsPrice, type RejectCode } from "@open-fuel-finder/fuel-core";

export type WireReading =
  | { readonly kind: "not-json" }
  | { readonly kind: "not-a-page" }
  | {
      readonly kind: "page";
      readonly prices: readonly PfsPrice[];
      readonly rejected: readonly (readonly [RejectCode, number])[];
    };

export function readWire(text: string): WireReading {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { kind: "not-json" };
  }
  const decoded = decodeFuelPricesPage(body);
  if (Result.isFailure(decoded)) return { kind: "not-a-page" };
  const { records, rejected } = decoded.success;
  return {
    kind: "page",
    prices: records.flatMap(({ prices }) => prices),
    rejected: Object.entries(rejected) as [RejectCode, number][],
  };
}
