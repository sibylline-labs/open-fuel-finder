# Contributing to Open Fuel Finder

Welcome! Every PR that makes UK fuel price open data faster, fairer, more transparent, and harder to game is warmly welcomed.

Before writing code, read **[`NOTICE.md`](NOTICE.md)**, **[`DESIGN.md`](DESIGN.md)**, and the live Sibylline platform docs below — **Pragma 2.0** and **Hera** enforce the repository's architecture and invariants automatically in CI.

---

## 1. Required Reading: Hera, Pragma 2.0 & Mandate

### Hera (`@sibylline-labs/hera` — Effect v4 LTS Runtime)
* **Docs:** [https://docs.sibylline.group/hera/](https://docs.sibylline.group/hera/)
* **Source:** [https://github.com/sibylline-labs/hera](https://github.com/sibylline-labs/hera)
* **Rules:** Effect v4 LTS only (`effect@4.2+`) — verify imports against `node_modules/effect`, never write Effect v3 idioms (`Context.Tag`, `catchAll`, `fork`, `@effect/platform`). Pure packages (`packages/*`) import only `@sibylline-labs/hera/core` or `@sibylline-labs/hera/dst` (zero `cloudflare:workers` or `node:*` imports).

### Pragma 2.0 (`@sibylline-labs/pragma` — Typed `pragma.ts` Architecture & Financial Gates)
* **Docs:** [https://docs.sibylline.group/pragma/](https://docs.sibylline.group/pragma/) · [Quickstart](https://docs.sibylline.group/pragma/quickstart/) · [Boundaries](https://docs.sibylline.group/pragma/boundaries/) · [Pragmas](https://docs.sibylline.group/pragma/pragmas/)
* **Source:** [https://github.com/sibylline-labs/pragma](https://github.com/sibylline-labs/pragma)
* **Rules:** Declare services, doors, clients, keys, and governed boundaries strictly in `pragma.ts`. Zero YAML manifests (`eris.yaml`, `pragma.yaml` fail closed). Zero home-rolled shims.
  ```bash
  bunx pragma lint . --strict
  bunx pragma inspect open-fuel-finder-aggregator
  bun run graph   # if the output changes, paste it into the graph block in README.md
  ```

### Mandate (`@sibylline-labs/mandate`)
* **Docs:** [https://docs.sibylline.group/mandate/](https://docs.sibylline.group/mandate/) · [Playground](https://docs.sibylline.group/mandate/playground/)
* **Source:** [https://github.com/sibylline-labs/mandate](https://github.com/sibylline-labs/mandate)
* **Rules:** Mandate proves that *some* passkey signed. Only `verifyMandate` in `apps/gateway` may authorise a write to the aggregator. It checks the mandate against the trader's access token and the traders held by `apps/enrolment`, which also counts its uses and refuses a request it has seen.

---

## 2. Development Setup

Install [Bun](https://bun.sh), [Node.js](https://nodejs.org) (for `cf`) and [`ast-grep`](https://ast-grep.github.io).

```bash
bun install --frozen-lockfile
bun run ci
bun run threat-sim   # 95 attacks, also part of ci
bun run dst:attest   # after committing; writes dst/attestation.json
```

The [live architecture graph](README.md#live-architecture-graph), [gateway routes](README.md#gateway-routes) and [proofs](README.md#proofs) are in the README.

Cloudflare Workers use the GA **`cf` CLI** (`cloudflare.config.ts`) — **never add `wrangler`, `wrangler.jsonc`, or `wrangler.toml`**.

---

## 3. Non-Negotiable Engineering Invariants

1. **Integer tenths-of-a-penny (`TenthsPpl`) & integer pence (`Pence`) only:** Zero floating-point currency division/multiplication (`rules/no-float-currency-literal.yml` and its `-tsx` twin, enforced by `ast-grep`). E.g. `142.7p/L` is stored as integer `1427` and formatted as `"0142.7000"` on the UK Fuel Finder API v1.3 wire.
2. **Monotonic price ordering:** A stale or reordered EPOS/MFT submission must NEVER overwrite a newer `price_last_updated` timestamp.
3. **Pure zero-I/O core:** `packages/fuel-core`, `packages/fuel-twins` and `packages/threat-sim` never import `node:*` or `cloudflare:workers` so detour math, SLA auditing, and `HeraDst` simulations run identically in Workers, Bun CI, and the browser DST Seed Lab.
4. **Honest detour economics:** Motorist recommendations account for round-trip detour fuel burn against fill-up litres, never misleading drivers to burn £2 of petrol to save £1.
5. **Bilingual & accessible:** All UI in `apps/web` meets WCAG 2.2 AA and supports `en-GB` / `cy-GB`. Add each string to both files in `apps/web/src/i18n`; see [`apps/web`](apps/web/README.md).
6. **Every guard has an attack:** A change to authentication, price rules or `pragma.ts` boundaries adds or updates a scenario in [`packages/threat-sim`](packages/threat-sim/README.md). Break the guard once and check that `bun run threat-sim` fails.
7. **Supply-chain hardening:** Never weaken `.npmrc` or `bunfig.toml`.

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
