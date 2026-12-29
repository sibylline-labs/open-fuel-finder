# Notice: Honest Scope, DESNZ's £3.6M Tender, and the Four Real Walls

> **Legal & Affiliation Disclaimer:** Open Fuel Finder is an independent, MIT-licensed open-source reference architecture published by Sibylline Labs. It is **not** affiliated with, endorsed by, or acting on behalf of the Department for Energy Security and Net Zero (DESNZ), the Competition and Markets Authority (CMA), or any Motor Fuel Trader.
>
> Public price snapshots ingested from UK government / retailer feeds are attributed under the **Open Government Licence v3.0 (OGL3)**.

---

## 1. What DESNZ `ocds-h6vhtk-06e122` Actually Procures

Under **The Motor Fuel Price (Open Data) Regulations 2025** (Part 1 of the **Data (Use and Access) Act 2025 (c. 18)**), ~98% of UK petrol filling stations (~8,300+ forecourts representing >99% of £27.5bn/yr UK road fuel spend) must report pump price changes **within 30 minutes** to an appointed aggregator.

In November 2026, DESNZ initiated preliminary market engagement (`ocds-h6vhtk-06e122`, open procurement ITT expected **February 2027**) for a **£3,600,000** initial 3-year contract (summer 2027 – 2030, +2yr extension to 2032) to operate the **Fuel Finder Aggregator Service** under Cabinet Office Mid-Tier Terms.

### Being Fair About What £3.6M Covers vs. What Software Costs

Not every pound of £3.6M is cloud servers — running a statutory national scheme involves:
* Trader onboarding & helpdesk support for ~8,300 independent & supermarket forecourts
* GOV.UK One Login / UK public-sector security assurance (`NCSC` / `Cyber Essentials Plus` / pen-testing)
* CMA statutory enforcement handoffs and motorist price-discrepancy triage

**Even after accounting for trader support and assurance**, the core engineering & hosting problem — receiving ~5,000–20,000 tiny JSON price updates/day across 8,300 stations and serving an edge-cached public JSON/CSV API — costs **~£20/month on Cloudflare Workers** and takes days, not £3.6M of consultancy burn.

**Where £20 comes from:** it is an estimate, not a bill. The [Workers Paid plan](https://developers.cloudflare.com/workers/platform/pricing/) is $5 a month (December 2026) and includes 10 million requests. 20,000 price updates a day is about 600,000 a month. The rest is room for people reading the prices.

---

## 2. The Four Real Walls

| # | Wall | Nature of Wall | How Open Fuel Finder Handles It |
|---|---|---|---|
| **1** | **Statutory Appointment & CMA Enforcement Handshake** | **Legal / designation gate** | Only the DESNZ-appointed aggregator receives mandatory legal submissions under the 2025 Regulations. We implement the exact UK Fuel Finder API v1.3 schema and MFT submission pipeline so any operator (or DESNZ itself) can audit or adopt it under MIT. |
| **2** | **Forecourt Onboarding & Legacy EPOS Connectors** | **Operational long tail** | Major supermarkets publish clean JSON, while small rural independent forecourts rely on manual web portals, SMS/CSV uploads, or legacy EPOS vendors. We provide a low-friction web/CSV/API submission UX plus automated malformed-price guardrails. |
| **3** | **GOV.UK One Login & Trader Identity Verification** | **Identity assurance gate** | Information Recipients authenticate via GOV.UK One Login OAuth2, and MFTs must prove legal control of each forecourt `node_id`. We enforce cryptographic trader authority via `@sibylline-labs/mandate` + Pragma 2.0 boundaries, with OAuth2 client credentials for recipients and traders. Checking who a trader is, and which forecourts are theirs, stays with the operator who enrols them. |
| **4** | **Stale Data, Clock Skew & Out-of-Order EPOS Retries** | **Genuine distributed-systems problem** | A delayed retry from an EPOS terminal must never overwrite a newer price change or fabricate a false CMA breach. Our `ForecourtRegistry` DO + 1,000-seed `HeraDst` simulation prove monotonic timestamp ordering and exact SLA auditing. |
