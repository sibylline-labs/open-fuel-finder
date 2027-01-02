# Open Fuel Finder

**An open-source, taxpayer-built reference implementation of the UK DESNZ £3.6M Fuel Finder Aggregator Service (`ocds-h6vhtk-06e122`, *The Motor Fuel Price (Open Data) Regulations 2025*) — built in public on Cloudflare Workers, [Hera](https://docs.sibylline.group/hera/), [Pragma 2.0](https://docs.sibylline.group/pragma/), and [Mandate](https://docs.sibylline.group/mandate/).**

> In November 2026, the Department for Energy Security and Net Zero (DESNZ) began market engagement (`ocds-h6vhtk-06e122`, open procurement ITT February 2027) for a **£3,600,000** 3-year contract (extendable to 5 years) to operate the **Fuel Finder Aggregator Service** — ingesting pump price changes from ~8,300 UK petrol filling stations within 30 minutes and serving an open public API.
>
> On Cloudflare Workers + Durable Objects, the entire statutory aggregator — MFT ingestion, 30-minute SLA enforcement, CMA breach audit, UK Fuel Finder API v1.3 distribution, detour-adjusted motorist finder, and MCP agent server — runs for **~£20/month**. Read **[`NOTICE.md`](NOTICE.md)** for the honest scope & statutory walls, and **[`CONTRIBUTING.md`](CONTRIBUTING.md)** to join in.

---

## What Open Fuel Finder Builds (on Real UK Statutory Specs & Live Feeds)

| Layer | Statutory Spec / Public Data | What Ships Here |
|---|---|---|
| **Information Recipient API v1.3** | UK Fuel Finder Public API (`/api/v1/pfs`, `/api/v1/pfs/fuel-prices`, `batch-number`, `effective-start-timestamp`, OAuth2 client credentials) | Wire-compatible JSON endpoints for `E10`, `E5`, `B7_STANDARD`, `B7_PREMIUM`, `B10`, `HVO`, SHA-256 `node_id`, and exact `"0142.7000"` tenths-of-a-penny formatting |
| **Motor Fuel Trader (MFT) Ingest** | *The Motor Fuel Price (Open Data) Regulations 2025* (30-min statutory update SLA) | Governed `FinancialWorker` submission door enforcing monotonic timestamps, anti-fat-finger bounds, cryptographic `@sibylline-labs/mandate` trader authority, and immutable snapshot versioning |
| **Live UK Open-Data Feeds** | Asda, Esso and SGN Retail JSON feeds (no API key), or the official Fuel Finder OAuth2 upstream with credentials | Reads the three retailers' own feeds, still published in the format of the [CMA interim scheme](https://www.gov.uk/guidance/access-fuel-price-data), which closed on 1 May 2026. Terms in [`NOTICE.md`](NOTICE.md#3-data-sources-and-attribution) |
| **CMA 30-Minute SLA & Rip-Off Audit** | CMA statutory monitoring role (Dec 2026 Annual Road Fuel Report) | Queue-driven price-swing and late-report events, supermarket vs motorway spread tracker, and an auditable late-report list for the CMA |
| **Detour-Adjusted Cheapest Finder** | Real motorist economics (fuel burned on detour vs tank fill size) | Pure integer math (`TenthsPpl` + `Pence`) ranking stations by **true net savings** after detour distance and tank litres |
| **Deterministic Proofs (DST)** | [`@sibylline-labs/hera/dst`](https://docs.sibylline.group/hera/) | Four seeded suites, 1,000 seeds each: newest price wins, late reports are never lost, a paged pull misses nothing, and no tenth of a penny changes |
| **Agent-Native `/mcp` Front Door** | Streamable HTTP MCP + [`@sibylline-labs/mandate`](https://docs.sibylline.group/mandate/) | `fuel_find_cheapest`, `fuel_detour_savings`, `fuel_motorway_spread`, `fuel_cma_compliance_report`, and `fuel_submit_mft_price` tools for motorists, satnavs, regulators, traders, and AI agents ([`apps/gateway`](apps/gateway/README.md)) |
| **Motorist & Trader Web App** | WCAG 2.2 AA, `en-GB` / `cy-GB` | Detour-adjusted finder, motorway price board, 30-minute reporting simulator, API v1.3 inspector, browser seed lab and live Pragma graph ([`apps/web`](apps/web/README.md)) |
| **Adversarial Threat Simulation** | [`packages/threat-sim`](packages/threat-sim/README.md), run by `bun run ci` | 95 attacks: forged trader mandates, missing or borrowed access tokens, spent mandates and replayed requests, traders enrolling themselves, stale-price rollback, `9999.9p` pump poison, float drift, and Pragma boundary erosion, each attacked against the real Workers and refused |

---

## Architecture (Enforced Statically by Pragma 2.0 + Hera)

Every bounded context is a Cloudflare Worker configured with **`cf`** (`cloudflare.config.ts`, zero `wrangler`), built on **Effect v4 LTS + [`@sibylline-labs/hera`](https://docs.sibylline.group/hera/)**, and checked statically by **[`@sibylline-labs/pragma`](https://docs.sibylline.group/pragma/) (`pragma.ts`)** — zero YAML manifests, zero hand-drawn diagrams that rot.

```text
open-fuel-finder/
├── pragma.ts                   # Estate root: domain objects, Arch & Finance packs
├── apps/
│   ├── gateway/                # EdgeGateway — UK Fuel Finder API v1.3, motorist API, /mcp & Mandate verification
│   ├── aggregator/             # FinancialWorker — ForecourtRegistry DO, MFT price submissions & monotonic snapshots
│   ├── enrolment/              # DomainWorker — TraderRegister DO: enrolled traders, mandate uses & replayed requests
│   ├── feed-ingest/            # IngestWorker — Live UK retailer JSON / Fuel Finder OAuth2 poller & CMA breach queue
│   ├── search/                 # DomainWorker — Geospatial tiling, Haversine search & detour-adjusted savings
│   └── web/                    # Bff — Motorist finder (en-GB / cy-GB), motorway rip-off board, DST Lab & £20/mo vs £3.6m banner
└── packages/
    ├── fuel-core/              # Pure zero-I/O TenthsPpl / Pence math, Fuel Finder v1.3 codec, detour & 30-min SLA engine
    ├── fuel-twins/             # Deterministic fault-injected MFT submission & CMA compliance DST twins
    └── threat-sim/             # Attacks on the gateway, enrolment & aggregator that must fail
```

### Live architecture graph

The output of `bun run graph`, verbatim. `bun run ci` fails if it falls behind `pragma.ts`.

```mermaid
flowchart LR
  classDef door fill:#3f2a12,stroke:#fb923c,color:#ffedd5
  classDef svc fill:#1e3a5f,stroke:#60a5fa,color:#f8fafc
  classDef res fill:#1f3d2b,stroke:#4ade80,color:#f8fafc
  classDef secret fill:#423117,stroke:#fbbf24,color:#fef3c7
  classDef config fill:#27272a,stroke:#a1a1aa,color:#f4f4f5
  classDef other fill:#3b2754,stroke:#c084fc,color:#f8fafc
  subgraph doors["door"]
    srn_door_open_fuel_finder_aggregator_audit[/"open-fuel-finder-aggregator/audit (binding)"/]:::door
    srn_door_open_fuel_finder_aggregator_snapshot[/"open-fuel-finder-aggregator/snapshot (binding · open)"/]:::door
    srn_door_open_fuel_finder_aggregator_submit[/"open-fuel-finder-aggregator/submit (binding)"/]:::door
    srn_door_open_fuel_finder_enrolment_admit[/"open-fuel-finder-enrolment/admit (binding)"/]:::door
    srn_door_open_fuel_finder_enrolment_operate[/"open-fuel-finder-enrolment/operate (binding)"/]:::door
    srn_door_open_fuel_finder_feed_ingest_breaches[/"open-fuel-finder-feed-ingest/breaches (queue)"/]:::door
    srn_door_open_fuel_finder_feed_ingest_poll[/"open-fuel-finder-feed-ingest/poll (cron)"/]:::door
    srn_door_open_fuel_finder_feed_ingest_status[/"open-fuel-finder-feed-ingest/status (binding · open)"/]:::door
    srn_door_open_fuel_finder_gateway_api[/"open-fuel-finder-gateway/api (binding · open)"/]:::door
    srn_door_open_fuel_finder_gateway_mcp[/"open-fuel-finder-gateway/mcp (binding · open)"/]:::door
    srn_door_open_fuel_finder_search_index[/"open-fuel-finder-search/index (binding · open)"/]:::door
    srn_door_open_fuel_finder_search_nearby[/"open-fuel-finder-search/nearby (binding · open)"/]:::door
    srn_door_open_fuel_finder_web_app[/"open-fuel-finder-web/app (binding · open)"/]:::door
  end
  subgraph svcs["svc"]
    srn_svc_fuel_core["fuel-core"]:::svc
    srn_svc_fuel_twins["fuel-twins"]:::svc
    srn_svc_open_fuel_finder_aggregator["open-fuel-finder-aggregator"]:::svc
    srn_svc_open_fuel_finder_enrolment["open-fuel-finder-enrolment"]:::svc
    srn_svc_open_fuel_finder_feed_ingest["open-fuel-finder-feed-ingest"]:::svc
    srn_svc_open_fuel_finder_gateway["open-fuel-finder-gateway"]:::svc
    srn_svc_open_fuel_finder_search["open-fuel-finder-search"]:::svc
    srn_svc_open_fuel_finder_web["open-fuel-finder-web"]:::svc
    srn_svc_root["root"]:::svc
    srn_svc_threat_sim["threat-sim"]:::svc
  end
  subgraph ress["res"]
    srn_res_cloudflare_durable_object_trader_register[("cloudflare/durable-object/trader-register")]:::res
    srn_res_cloudflare_queue_fuel_events[("cloudflare/queue/fuel-events")]:::res
    srn_res_cma_service_interim_road_fuel_feeds[("cma/service/interim-road-fuel-feeds")]:::res
    srn_res_desnz_service_fuel_finder[("desnz/service/fuel-finder")]:::res
  end
  srn_door_open_fuel_finder_web_app -->|"binding: query#raw -> ranking#received, spreads#received · wire:answer@1"| srn_door_open_fuel_finder_gateway_api
  srn_res_cloudflare_queue_fuel_events ==>|"queue:pull: breach-event#recorded, price-swing#observed -> void · trust:secret:open-fuel-finder-feed-ingest/FUEL_FINDER_CLIENT_SECRET"| srn_door_open_fuel_finder_feed_ingest_breaches
  srn_svc_open_fuel_finder_feed_ingest -->|"binding: listing#raw -> void"| srn_door_open_fuel_finder_search_index
  srn_svc_open_fuel_finder_feed_ingest ==>|"queue:push: breach-event#recorded, price-swing#observed -> void · trust:secret:open-fuel-finder-feed-ingest/FUEL_FINDER_CLIENT_SECRET"| srn_res_cloudflare_queue_fuel_events
  srn_svc_open_fuel_finder_feed_ingest -->|"https: ∅ -> void"| srn_res_cma_service_interim_road_fuel_feeds
  srn_svc_open_fuel_finder_feed_ingest -->|"https: ∅ -> void"| srn_res_desnz_service_fuel_finder
  srn_svc_open_fuel_finder_gateway -->|"binding: api-access#verified -> void · trust:secret:open-fuel-finder-gateway/SESSION_SIGNING_KEY"| srn_door_open_fuel_finder_aggregator_audit
  srn_svc_open_fuel_finder_gateway -->|"binding: query#raw -> void"| srn_door_open_fuel_finder_aggregator_snapshot
  srn_svc_open_fuel_finder_gateway -->|"binding: mandate#verified -> void · trust:allOf(res:cloudflare/durable-object/trader-register & secret:open-fuel-finder-gateway/SESSION_SIGNING_KEY)"| srn_door_open_fuel_finder_aggregator_submit
  srn_svc_open_fuel_finder_gateway -->|"binding: api-access#verified -> void · trust:secret:open-fuel-finder-gateway/SESSION_SIGNING_KEY"| srn_door_open_fuel_finder_enrolment_admit
  srn_svc_open_fuel_finder_gateway -->|"binding: api-access#verified, enrolment#submitted -> void · trust:secret:open-fuel-finder-gateway/SESSION_SIGNING_KEY"| srn_door_open_fuel_finder_enrolment_operate
  srn_svc_open_fuel_finder_gateway -->|"binding: breach-event#raw -> void"| srn_door_open_fuel_finder_feed_ingest_status
  srn_svc_open_fuel_finder_gateway -->|"binding: query#raw -> void"| srn_door_open_fuel_finder_search_nearby
  srn_svc_open_fuel_finder_web -->|"binding: query#raw -> void · wire:answer@1"| srn_door_open_fuel_finder_gateway_api
```

### Gateway routes

| Route | Serves | Needs |
|---|---|---|
| `GET /v1/fuel/nearby`, `/v1/fuel/along-route`, `/v1/fuel/spreads` | motorist search and price spreads | nothing |
| `POST /api/v1/oauth/generate_access_token` | Fuel Finder API v1.3 tokens | a client id and secret |
| `GET /api/v1/pfs`, `/api/v1/pfs/fuel-prices` | Fuel Finder API v1.3 pages | a bearer token with `fuelfinder.read` |
| `PUT /v1/mft/forecourts`, `POST /v1/mft/prices` | trader writes (this project's own routes) | a `fuelfinder.write` token and the same trader's Mandate |
| `PUT`, `DELETE /v1/operator/traders/{memberId}`, `PATCH …/forecourts` | the operator's enrolment of traders | a bearer token with `fuelfinder.enrol` |
| `POST /mcp` | MCP server for agents | depends on the tool |
| `GET /healthz` | which secrets and bindings are present | nothing |

Details and request signing are in [`apps/gateway`](apps/gateway/README.md). Enrolled traders are kept by [`apps/enrolment`](apps/enrolment/README.md).

## Proofs

```bash
bun run threat-sim   # 95 attacks on the real gateway, enrolment and aggregator; all must be refused
bun run ci           # includes the threat simulation and all four DST suites
bun run dst:attest   # write dst/attestation.json for the checked-out commit
```

| Suite (1,000 seeds each) | What a pass shows |
|---|---|
| `mft-monotonic-price-timestamps` | the newest valid report is published, whatever order reports arrive in |
| `cma-sla-breach-zero-loss` | every report over 30 minutes late is recorded once, and no on-time trader is accused |
| `batch-cursor-snapshot-consistency` | a finished pull misses no price published before it began |
| `price-value-conservation` | every tenth of a penny reported is recorded once, unchanged, and is what gets published |

Each suite also switches on planted bugs and requires them to fail. `dst:attest` attests `price-value-conservation`, the simulation `pragma.ts` requires of the aggregator. It refuses to run with uncommitted changes, and a committed attestation names an earlier commit than the one holding it, so run it on the checkout you are judging.

The [threat simulation](packages/threat-sim/README.md) runs eight scenarios: `forged-mandate`, `tokenless-mandate`, `spent-mandate`, `self-enrolment`, `stale-rollback`, `pump-poison`, `float-drift` and `boundary-erosion`, with controls that must succeed.

### Core Platform Documentation

New to the stack? Start here before opening your first PR:

* **Hera SDK (Effect v4 LTS runtime for Workers, DOs & CLIs):** [docs.sibylline.group/hera](https://docs.sibylline.group/hera/) · [github.com/sibylline-labs/hera](https://github.com/sibylline-labs/hera)
* **Pragma 2.0 (typed `pragma.ts` architecture & financial gates):** [docs.sibylline.group/pragma](https://docs.sibylline.group/pragma/) · [Quickstart](https://docs.sibylline.group/pragma/quickstart/) · [Boundaries](https://docs.sibylline.group/pragma/boundaries/) · [github.com/sibylline-labs/pragma](https://github.com/sibylline-labs/pragma)
* **Mandate (passkey-signed cryptographic authority):** [docs.sibylline.group/mandate](https://docs.sibylline.group/mandate/) · [Playground](https://docs.sibylline.group/mandate/playground/) · [github.com/sibylline-labs/mandate](https://github.com/sibylline-labs/mandate)

---

## Quick Start

Requires [Bun](https://bun.sh) (`1.4+`), [Node.js](https://nodejs.org) (for the `cf` CLI) and [`ast-grep`](https://ast-grep.github.io).

```bash
bun install
bun run ci          # typecheck, oxlint, ast-grep, pragma lint --strict, web build, unit & DST tests, threat simulation
bun run threat-sim  # attack the gateway and aggregator on their own
bun run graph       # render live Mermaid architecture graph from pragma.ts
```

To run the site with the other five Workers behind it, see [`apps/web`](apps/web/README.md#run-it).

## License

MIT — see [`LICENSE`](LICENSE).
