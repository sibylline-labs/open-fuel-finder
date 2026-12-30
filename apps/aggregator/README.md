# aggregator

Takes price reports from Motor Fuel Traders, publishes them as UK Fuel Finder API v1.3 pages, and lists every report that arrived more than 30 minutes after its pump changed.

## Entrypoints

All three are reachable only over a service binding from the gateway, which verifies who is calling.

| Entrypoint | Method | Does |
|---|---|---|
| `AggregatorEntrypoint` | `register({ mandates, forecourts })` | Adds or updates up to 500 forecourts |
| | `submit({ mandates, reports })` | Takes 1 to 500 price reports |
| `SnapshotEntrypoint` | `handle(request)` | Serves `GET /api/v1/pfs` and `GET /api/v1/pfs/fuel-prices`; call it with `Hera.httpRpcClient` |
| `AuditEntrypoint` | `breaches({ afterSeq, limit })` | Lists late reports for the CMA. It names traders, so check who is asking first |
| | `prune({ receiptRetentionDays, breachRetentionDays, limit?, dryRun? })` | Prunes superseded historical receipts past configurable retention windows (`null` keeps all); never touches forecourts, published quotes, or the active quote's receipt |

## Price reports

Each report gets its own answer, in the order sent, so one bad report never refuses the rest.

| `outcome` | Meaning |
|---|---|
| `published` | It is now the price shown |
| `superseded` | Recorded, but a later report is already published |
| `duplicate` | Already received. Sending a report again is always safe |
| `refused` | Not recorded; `code` says why |

A report is refused with one of these codes:

- `outside-mandate`: no mandate sent covers the forecourt.
- `above-mandate-price`: the price is over the mandate's cap.
- `unknown-forecourt`: the forecourt is not registered.
- `price-out-of-bounds`: the price is outside 50.0p to 500.0p per litre.
- `timestamp-order`: the pump change is dated after the report.
- `timestamp-in-future`: the report is dated more than 5 minutes ahead of the registry.
- `conflicting-report`: a different price was already received with the same report time.

## Late reports

Lateness runs from the pump change to the moment the registry receives the report, on the registry's clock. The trader's own report time orders prices but never decides lateness.

- Exactly 30 minutes is on time.
- The first report of a change at a given price settles it. Sending or confirming that price again later is not a breach.
- A late correction to a wrong price is a breach.
- A change from before the forecourt registered is timed from its registration.
- A late report is recorded even when a newer price is already published.

## Reading pages

Pages hold 500 forecourts. `batch-number` starts at 1, and a page past the last one is a 404. Every page carries an `x-next-effective-start` header: keep the one from page 1 and send it as `effective-start-timestamp` on the next pull.

- `effective-start-timestamp` selects what was published since that time, not what changed at the pump since then. A late report therefore still reaches the next pull.
- Forecourts are ordered by registration and never removed, so prices changing during a pull cannot hide one that has yet to be read. A forecourt can appear on two pages; keep the later `price_last_updated`.

## State

`ForecourtRegistry` is one Durable Object for the whole country, pinned to US jurisdiction. A report, its lateness and the price it publishes commit in one transaction. Reports are kept indefinitely by default; `AuditEntrypoint.prune` provides a bounded, configurable retention-pruning hook (separate windows for on-time receipts vs CMA breach records, with `dryRun` support) once a statutory retention period is specified.

Local `workerd` has no Durable Object jurisdictions, so set `HERA_LOCAL_WORKERD=1` in development only.

## Proofs

[`packages/fuel-twins`](../../packages/fuel-twins) simulates the registry under delays, crashes, retries and clock steps, 1,000 seeds a suite, and checks that planted bugs are caught. The simulation shares [`src/rules.ts`](src/rules.ts) with this Worker, and a test holds its answers to the real Durable Object's.

`bun run dst:attest` runs the simulation Pragma requires of this service and writes [`dst/attestation.json`](../../dst/attestation.json) for the current commit. A committed file cannot name its own commit, so run it again on the checkout being judged.
