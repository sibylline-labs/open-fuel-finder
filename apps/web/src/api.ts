/** The browser's calls to this site's own `/api/fuel` routes. */
import type { Ranking, Spreads } from "./contract.ts";

interface Routes {
  readonly nearby: Ranking;
  readonly "along-route": Ranking;
  readonly spreads: Spreads;
}

export class FuelError extends Error {
  override readonly name = "FuelError";
  readonly reason: "place" | "input" | "unavailable";
  constructor(reason: FuelError["reason"]) {
    super(reason);
    this.reason = reason;
  }
}

function reasonFor({ status }: Response): FuelError["reason"] {
  if (status === 404) return "place";
  return status === 400 ? "input" : "unavailable";
}

export async function getFuel<R extends keyof Routes>(
  route: R,
  query: Readonly<Record<string, string>>,
  signal: AbortSignal,
): Promise<Routes[R]> {
  const response = await fetch(`/api/fuel/${route}?${new URLSearchParams(query)}`, { signal });
  if (!response.ok) throw new FuelError(reasonFor(response));
  // Decoded against `contract.ts` by the Worker before it was sent.
  return (await response.json()) as Routes[R];
}
