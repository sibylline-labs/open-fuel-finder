# CLAUDE.md — Agent Contributor Guide (`sibylline-labs/open-fuel-finder`)

Open Fuel Finder is a **public, MIT-licensed** UK DESNZ Fuel Finder Aggregator Service reference implementation (`ocds-h6vhtk-06e122`, *The Motor Fuel Price (Open Data) Regulations 2025*) built on Cloudflare Workers, **Hera** (`@sibylline-labs/hera` + Effect v4 LTS), **Pragma 2.0** (`@sibylline-labs/pragma`), and **Mandate** (`@sibylline-labs/mandate`).

## Stack & Documentation References

* **Hera SDK (Effect v4 LTS):** https://docs.sibylline.group/hera/ (`node_modules/@sibylline-labs/hera`)
* **Pragma 2.0 (`pragma.ts`):** https://docs.sibylline.group/pragma/ (`node_modules/@sibylline-labs/pragma`)
* **Mandate:** https://docs.sibylline.group/mandate/ (`node_modules/@sibylline-labs/mandate`)
* **Design System:** `DESIGN.md` (Sigil palette: paper `#f5f2ee`, ink `#0a0a0a`, lime `#8bc540`, forest `#1a6b3c`, teal `#0d2e2b`, Playfair Display + DM Sans + JetBrains Mono, `en-GB` + `cy-GB`).

## Strict Rules

1. **Public repo hygiene:** Never put private tracker keys (`SKW-`, `FLUID-`, `ENG-`, `HYP-`, `SDK-`), internal URLs, private org IDs, or `thoughts/` directories into commits, code, comments, or PR bodies.
2. **Effect v4 LTS + Hera only:** Verify Effect APIs against `node_modules/effect` `.d.ts` — never write Effect v3 idioms.
3. **Real Pragma 2.0 only:** Declare architecture in `pragma.ts` using `@sibylline-labs/pragma`, `@sibylline-labs/pragma/arch`, and `@sibylline-labs/pragma/finance`. Never create `eris.yaml`, `pragma.yaml`, or home-rolled Pragma shims.
4. **Cloudflare `cf` CLI only:** Use `cloudflare.config.ts` and `cf`. Never add `wrangler`.
5. **Integer `TenthsPpl` & `Pence` only:** Zero floating-point currency math anywhere.
6. **Keep `README.md`, `NOTICE.md`, and `CONTRIBUTING.md` current** and linked to live Hera & Pragma 2.0 docs whenever new surfaces land.
7. **Supply-chain hardening:** Never weaken `.npmrc` or `bunfig.toml`.

## Verification

```bash
bun run ci
```
