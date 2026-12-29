import { beforeAll, expect, test } from "bun:test";
import { findPostcodeDistrict, UK_SEED_PACK } from "@open-fuel-finder/fuel-core";
import { makeStack } from "../../gateway/test/harness.ts";
import type { WebEnv } from "../src/bff.ts";
import type { Ranking, Spreads } from "../src/contract.ts";
import { CITY_NAMES, resolvePlace } from "../src/places.ts";

// Loaded after the harness has registered its `cloudflare:workers` stub.
const { makeSite } = await import("../src/bff.ts");

const stack = makeStack({ SESSION_SIGNING_KEY: "", OAUTH_CLIENTS: "[]", MFT_TRADERS: "[]" });
const live: WebEnv = { GATEWAY: { fetch: stack.gateway } };
const site = makeSite({ renderPage: () => new Response("<p>page</p>"), enforceCsp: true });
const get = (path: string, env = live) => site.fetch(new Request(`https://fuel.example${path}`), env);

const problem = async (path: string, env?: WebEnv) => {
  const response = await get(path, env);
  const { code } = (await response.json()) as { code: string };
  return `${response.status} ${code}`;
};
const answering = (body: Response): WebEnv => ({ GATEWAY: { fetch: async () => body } });

beforeAll(async () => {
  expect(await stack.index.index(UK_SEED_PACK)).toMatchObject({ ok: true });
});

// admits: integration: a Welsh city name through the site, gateway and search, decoded against the real answers
test("ranks pumps near a city, along a journey, and across the regions", async () => {
  const near = await get("/api/fuel/nearby?near=Caerdydd&fuel=E10&litres=40&mpg=40");
  expect(near.status).toBe(200);
  const { baseline, stations } = (await near.json()) as Ranking;
  expect(stations.map(({ totalPence }) => totalPence)).toEqual(
    stations.map(({ totalPence }) => totalPence).toSorted((a, b) => a - b),
  );
  expect(stations.map(({ nodeId }) => nodeId)).toContain(baseline!.nodeId);

  const journey = await get("/api/fuel/along-route?from=London&to=E1&fuel=E10");
  expect(((await journey.json()) as Ranking).stationsFound).toBeGreaterThan(0);

  const spreads = (await (await get("/api/fuel/spreads?fuel=E10")).json()) as Spreads;
  expect(spreads.regions).toHaveLength(12);
  expect(spreads.uk.motorway).toEqual({ stations: 0, medianTenthsPpl: null });
});

// admits: integration: which failures are the reader's to fix, and that none is papered over with other prices
test("passes on a refusal of the search, and says so when the gateway fails", async () => {
  const search = "/api/fuel/nearby?near=CF10&fuel=E10";
  expect(await problem("/api/fuel/nearby?near=ZZ99&fuel=E10")).toBe("404 not_found");
  expect(await problem("/api/fuel/nearby?near=CF10&fuel=COAL")).toBe("400 bad_request");
  expect(await problem(`${search}&admin=1`)).toBe("400 invalid_query");
  expect(await problem(search, {})).toBe("503 service_unavailable");
  expect(await problem(search, { GATEWAY: { fetch: () => Promise.reject(new Error("down")) } })).toBe(
    "503 service_unavailable",
  );
  expect(await problem(search, answering(Response.json({ stations: "none" })))).toBe("503 service_unavailable");
  expect(await problem(search, answering(new Response("oops", { status: 500 })))).toBe("503 service_unavailable");
});

// admits: integration: a mistyped district in the table is a "place not found" for that one city
test("knows where every listed city is", () => {
  expect(CITY_NAMES.filter((city) => findPostcodeDistrict(resolvePlace(city)) === null)).toEqual([]);
});

// admits: boundary-io: a page whose policy and scripts carry different nonces loads with no scripts at all
test("gives each page its own script nonce", async () => {
  const seen: string[] = [];
  const pages = makeSite({
    renderPage: (_request, nonce) => {
      seen.push(nonce);
      return new Response("<p>page</p>");
    },
    enforceCsp: true,
  });
  for (const nonce of [0, 1]) {
    const { headers } = await pages.fetch(new Request("https://fuel.example/"), live);
    expect(headers.get("content-security-policy")).toContain(`'nonce-${seen[nonce]}'`);
  }
  expect(new Set(seen).size).toBe(2);
});
