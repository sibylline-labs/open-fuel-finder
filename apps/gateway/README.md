# Gateway

The public front door. It serves motorist search, the UK Fuel Finder API v1.3 for information recipients, price submission for motor fuel traders, and an MCP server for agents. It keeps no data: every answer comes from the search, aggregator or [enrolment](../enrolment/README.md) Worker.

## Routes

| Route | Needs |
|---|---|
| `GET /v1/fuel/nearby`, `/v1/fuel/along-route`, `/v1/fuel/spreads` | nothing; see [search](../search/README.md) |
| `POST /api/v1/oauth/generate_access_token` | a client id and secret |
| `GET /api/v1/pfs`, `GET /api/v1/pfs/fuel-prices` | a bearer token with `fuelfinder.read` |
| `PUT /v1/mft/forecourts`, `POST /v1/mft/prices` | a bearer token with `fuelfinder.write`, and the same trader's Mandate |
| `PUT /v1/operator/traders/{memberId}`, `PATCH /v1/operator/traders/{memberId}/forecourts`, `DELETE /v1/operator/traders/{memberId}` | a bearer token with `fuelfinder.enrol` |
| `POST /mcp` | depends on the tool |

The token and page routes follow the published v1.3 API. The `/v1/mft` and `/v1/operator` routes are this project's own.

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
- the passkey is one [enrolled](#enrolling-traders) for the token's own client, and signed for that trader's own site;
- every link of the mandate is genuine, no wider than the one before, and in date;
- the request's method, address and body are the ones signed, less than a minute ago;
- each forecourt is enrolled to the trader, and each price is within the mandate;
- this signed request has not been accepted before, and the mandate has uses left.

Every other refusal is a 403. When the mandate is at fault, `reason` says why. An accepted request answers one outcome for each report; the [aggregator](../aggregator/README.md#price-reports) lists them.

An accepted request spends one of the mandate's `max_uses`, however many forecourts it covers. If the mandate was handed on to another key, the use also counts against the mandate it came from. A refused request spends nothing. Once the uses run out, `reason` is `exhausted`.

A signed request works once. If its reply is lost, sign it again and send that: the same bytes are refused as `pop_replayed`. A price that had already arrived answers `duplicate` and changes nothing.

To end a mandate early, remove the trader, or take its client out of `OAUTH_CLIENTS`.

## Enrolling traders

The operator is an API client with the `fuelfinder.enrol` scope. That scope decides who may set prices, so give it to one client that does nothing else.

| Request | Body | Answers |
|---|---|---|
| `PUT /v1/operator/traders/{memberId}` | `{ clientId, publicKey: { x, y }, rpId, origin }` | `outcome`: `enrolled`, `changed` or `unchanged` |
| `PATCH /v1/operator/traders/{memberId}/forecourts` | `{ add: [nodeId], remove: [nodeId] }`, up to 500 in each | `forecourts`: how many the trader now has |
| `DELETE /v1/operator/traders/{memberId}` | none | `outcome`: `removed` |

- `memberId` is the `member_id` the trader signs its mandates as, and `publicKey` is its passkey. `rpId` and `origin` are the site the passkey was created on.
- A new trader has no forecourts, so it can send nothing until some are added.
- Each change applies from the trader's next request.
- A passkey can belong to one trader only: a second is a 409. An unknown `memberId` is a 404.
- Removing a trader and enrolling it again makes its unexpired mandates work again, with the uses they had left.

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

Both are Worker secrets. While one is unset or malformed, the routes that need it answer 503.

| Name | Holds |
|---|---|
| `SESSION_SIGNING_KEY` | the keys that sign access tokens: `v1:<hex>`, a P-256 private key as PKCS#8 DER. To rotate, add a `v2:` entry and drop `v1:` an hour later |
| `OAUTH_CLIENTS` | a JSON list of `{ clientId, secretSha256, scopes }`. Scopes are `fuelfinder.read`, `fuelfinder.write`, `fuelfinder.audit` and `fuelfinder.enrol`. Use random secrets of 32 characters or more |

This prints a new signing key:

```bash
bun -e 'const { privateKey } = require("node:crypto").generateKeyPairSync("ec", { namedCurve: "P-256" }); process.stdout.write("v1:" + privateKey.export({ type: "pkcs8", format: "der" }).toString("hex"))'
```

A Worker secret holds 5 KB, which is about 35 API clients in `OAUTH_CLIENTS`. A national service needs a store for its clients too.

## Proofs

[`packages/threat-sim`](../../packages/threat-sim) attacks this Worker, enrolment and the aggregator in CI.
