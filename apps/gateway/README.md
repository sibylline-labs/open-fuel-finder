# Gateway

The public front door. It serves motorist search, the UK Fuel Finder API v1.3 for information recipients, price submission for motor fuel traders, and an MCP server for agents. It keeps no data: every answer comes from the search or aggregator Worker.

## Routes

| Route | Needs |
|---|---|
| `GET /v1/fuel/nearby`, `/v1/fuel/along-route`, `/v1/fuel/spreads` | nothing; see [search](../search/README.md) |
| `POST /api/v1/oauth/generate_access_token` | a client id and secret |
| `GET /api/v1/pfs`, `GET /api/v1/pfs/fuel-prices` | a bearer token with `fuelfinder.read` |
| `PUT /v1/mft/forecourts`, `POST /v1/mft/prices` | a bearer token with `fuelfinder.write`, and the same trader's Mandate |
| `POST /mcp` | depends on the tool |

The token and page routes follow the published v1.3 API. The `/v1/mft` routes are this project's own.

## Access tokens

Send `client_id`, `client_secret` and optionally `scope` as a form or as JSON. A token lasts an hour. Taking a client, or one of its scopes, out of `OAUTH_CLIENTS` ends its tokens at once.

## Trader mandates

A trader needs two things to send forecourts or prices: an access token with `fuelfinder.write`, and a mandate. Neither works alone, and both must belong to the same trader.

The trader signs a [Mandate](https://docs.sibylline.group/mandate/) with a passkey. Its scopes name each forecourt and the highest price allowed there:

```text
mandate:fuel:mft_publish?max_ppl_tenths=2000&node_id=<64 hex digits>
```

The mandate names a second key, held by the till or agent, which signs every request. The trader can pass that key a narrower mandate, but never a wider one.

```ts
import { signHttpRequest } from "@sibylline-labs/mandate";

const body = JSON.stringify({
  reports: [
    {
      nodeId,
      fuelType: "E10",
      priceTenthsPpl: 1427, // 142.7p
      reportedAt: "2027-01-05T09:02:00Z",
      pumpChangedAt: "2027-01-05T09:00:00Z",
    },
  ],
});
const request = new Request(`${gateway}/v1/mft/prices`, { method: "POST", body });
const { headers } = await signHttpRequest(request, mandate, requestKey);
await fetch(request.url, { method: "POST", body, headers: { ...headers, authorization: `Bearer ${accessToken}` } });
```

The gateway refuses the whole request, and does not call the aggregator, unless all of these hold:

- the access token is valid (401 if not) and carries `fuelfinder.write`;
- the passkey is one enrolled in `MFT_TRADERS` for the token's own client, and signed for that trader's own site;
- every link of the mandate is genuine, no wider than the one before, and in date;
- the request's method, address and body are the ones signed, less than a minute ago;
- each forecourt is enrolled to the trader, and each price is within the mandate.

Every other refusal is a 403. When the mandate is at fault, `reason` says why. An accepted request answers one outcome for each report; the [aggregator](../aggregator/README.md#price-reports) lists them.

Two limits to know about:

- A mandate's `max_uses` is not counted. To end a mandate early, take the trader out of `MFT_TRADERS`, or its client out of `OAUTH_CLIENTS`.
- A captured request can be sent again for about a minute. A price sent twice is a `duplicate` and changes nothing. A forecourt's details could be set back to those in the captured request.

## MCP

`/mcp` is a Streamable HTTP server without sessions. It speaks MCP `2026-07-28`, and answers clients of `2025-03-26`, `2025-06-18` and `2025-11-25`. It refuses requests that carry an `Origin`, so a web page cannot call it.

| Tool | Does | Needs |
|---|---|---|
| `fuel_find_cheapest` | cheapest fill-up near a place, counting the drive | nothing |
| `fuel_detour_savings` | the same along a journey | nothing |
| `fuel_motorway_spread` | motorway against supermarket prices | nothing |
| `fuel_cma_compliance_report` | prices reported over 30 minutes late | a bearer token with `fuelfinder.audit` |
| `fuel_submit_mft_price` | publishes a trader's prices | a bearer token with `fuelfinder.write`, and the HTTP request signed with a Mandate |

## Secrets

All three are Worker secrets. While one is unset or malformed, the routes that need it answer 503.

| Name | Holds |
|---|---|
| `SESSION_SIGNING_KEY` | the keys that sign access tokens: `v1:<hex>`, a P-256 private key as PKCS#8 DER. To rotate, add a `v2:` entry and drop `v1:` an hour later |
| `OAUTH_CLIENTS` | a JSON list of `{ clientId, secretSha256, scopes }`. Scopes are `fuelfinder.read`, `fuelfinder.write` and `fuelfinder.audit`. Use random secrets of 32 characters or more |
| `MFT_TRADERS` | a JSON list of `{ clientId, memberId, publicKey: { x, y }, rpId, origin, nodeIds }` |

This prints a new signing key:

```bash
bun -e 'const { privateKey } = require("node:crypto").generateKeyPairSync("ec", { namedCurve: "P-256" }); process.stdout.write("v1:" + privateKey.export({ type: "pkcs8", format: "der" }).toString("hex"))'
```

A Worker secret holds 5 KB, which is about 70 forecourts in `MFT_TRADERS`. A national service needs a store for its traders instead.

## Proofs

[`packages/threat-sim`](../../packages/threat-sim) attacks this Worker and the aggregator in CI.
