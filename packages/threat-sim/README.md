# Threat simulation

Attacks the real gateway, enrolment and aggregator Workers, held in memory, and fails CI if anything gets through.

```bash
bun run threat-sim
```

| Scenario | What it tries |
|---|---|
| `forged-mandate` | invented, altered, copied, expired and out-of-scope trader mandates, over REST and MCP. None may reach the aggregator |
| `tokenless-mandate` | a good mandate with no access token, a forged one, a read-only one or a rival's. None may reach the aggregator |
| `spent-mandate` | mandates past `max_uses`, handed on to get round it, or signed by a removed trader, and signed requests sent again. None may reach the aggregator |
| `self-enrolment` | enrolling a trader, or adding a forecourt, without the operator's token |
| `stale-rollback` | putting an old price back with late, repeated, conflicting and future-dated reports |
| `pump-poison` | publishing 9999.9p through the gateway, and past it |
| `float-drift` | fractional prices on the wire, and floating point in the source |
| `boundary-erosion` | loosening the boundaries declared in `pragma.ts` |

Each scenario also has controls: honest requests that must succeed. Without them, a gateway that refused everything would pass.

An attack names the exact refusal it expects, so being stopped by the wrong check is a failure too.

## Adding an attack

Add a line to a scenario, or a new `Scenario` to `SCENARIOS` in [`src/index.ts`](src/index.ts). Then break the guard it is meant to test and check that the run fails.

This package imports no `node:*` or `cloudflare:*` module. [`scripts/threat-sim.ts`](../../scripts/threat-sim.ts) supplies the Workers, `ast-grep` and the files.
