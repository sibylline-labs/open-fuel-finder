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
| **Live UK Open-Data Feeds** | Public UK retailer JSON feeds (zero API key required!) + official Fuel Finder OAuth2 upstream | Works live today against real public UK forecourt JSON feeds + authentic UK nationwide seed pack (Cardiff, London, Birmingham, Manchester, Edinburgh, Belfast) |
| **CMA 30-Minute SLA & Rip-Off Audit** | CMA statutory monitoring role (Dec 2026 Annual Road Fuel Report) | Queue-driven staleness/breach detector, regional supermarket vs motorway spread tracker, and auditable CMA compliance export |
| **Detour-Adjusted Cheapest Finder** | Real motorist economics (fuel burned on detour vs tank fill size) | Pure integer math (`TenthsPpl` + `Pence`) ranking stations by **true net savings** after detour distance and tank litres |
| **Deterministic Proofs (DST)** | [`@sibylline-labs/hera/dst`](https://docs.sibylline.group/hera/) | Seeded simulation proving out-of-order trader pushes NEVER overwrite newer prices, duplicate retries are idempotent, and zero >30-min SLA breaches are dropped |
| **Agent-Native `/mcp` Front Door** | Streamable HTTP MCP + [`@sibylline-labs/mandate`](https://docs.sibylline.group/mandate/) | `fuel_find_cheapest`, `fuel_detour_savings`, `fuel_motorway_spread`, `fuel_cma_compliance_report`, and `fuel_submit_mft_price` tools for motorists, satnavs, regulators, traders, and AI agents ([`apps/gateway`](apps/gateway/README.md)) |
| **Motorist & Trader Web App** | WCAG 2.2 AA, `en-GB` / `cy-GB` | Detour-adjusted finder, motorway price board, 30-minute reporting simulator, API v1.3 inspector, browser seed lab and live Pragma graph ([`apps/web`](apps/web/README.md)) |
| **Adversarial Threat Simulation** | [`packages/threat-sim`](packages/threat-sim/README.md), run by `bun run ci` | Forged trader mandates, missing or borrowed access tokens, stale-price rollback, `9999.9p` pump poison, float drift, and Pragma boundary erosion, each attacked against the real Workers and refused |

---

## Architecture (Enforced Statically by Pragma 2.0 + Hera)

Every bounded context is a Cloudflare Worker configured with **`cf`** (`cloudflare.config.ts`, zero `wrangler`), built on **Effect v4 LTS + [`@sibylline-labs/hera`](https://docs.sibylline.group/hera/)**, and checked statically by **[`@sibylline-labs/pragma`](https://docs.sibylline.group/pragma/) (`pragma.ts`)** — zero YAML manifests, zero hand-drawn diagrams that rot.

```text
open-fuel-finder/
├── pragma.ts                   # Estate root: domain objects, Arch & Finance packs
├── apps/
│   ├── gateway/                # EdgeGateway — UK Fuel Finder API v1.3, motorist API, /mcp & Mandate verification
│   ├── aggregator/             # FinancialWorker — ForecourtRegistry DO, MFT price submissions & monotonic snapshots
│   ├── feed-ingest/            # IngestWorker — Live UK retailer JSON / Fuel Finder OAuth2 poller & CMA breach queue
│   ├── search/                 # DomainWorker — Geospatial tiling, Haversine search & detour-adjusted savings
│   └── web/                    # Bff — Motorist finder (en-GB / cy-GB), motorway rip-off board, DST Lab & £20/mo vs £3.6m banner
└── packages/
    ├── fuel-core/              # Pure zero-I/O TenthsPpl / Pence math, Fuel Finder v1.3 codec, detour & 30-min SLA engine
    ├── fuel-twins/             # Deterministic fault-injected MFT submission & CMA compliance DST twins
    └── threat-sim/             # Attacks on the gateway & aggregator that must fail
```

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

To run the site with all five Workers behind it, see [`apps/web`](apps/web/README.md#run-it).

## License

MIT — see [`LICENSE`](LICENSE).
