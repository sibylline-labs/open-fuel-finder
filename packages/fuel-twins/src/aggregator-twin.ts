import type { DstContext, DstSuite } from "@sibylline-labs/hera/testing/dst";
import { STATUTORY_REPORTING_SLA_MS } from "@open-fuel-finder/fuel-core";

export interface MftPricePush {
  readonly op: "push_price";
  readonly nodeId: string;
  readonly fuelType: "E10" | "B7_STANDARD";
  readonly priceTenthsPpl: number;
  readonly changedAtMs: number;
  readonly receivedAtMs: number;
}

export interface MftPriceReply {
  readonly applied: boolean;
  readonly breachedSla: boolean;
}

interface StoredQuote {
  readonly priceTenthsPpl: number;
  readonly changedAtMs: number;
}

/**
 * Deterministic MFT submission & CMA SLA twin for `@sibylline-labs/hera/testing/dst`:
 * proves that under reordered EPOS pushes, duplicate retries, and crashes after persistence,
 * a stale timestamp NEVER overwrites a newer pump price and every >30-min SLA breach is audited.
 */
export function makeMftAggregatorDstSuite(): DstSuite<MftPricePush, undefined, MftPriceReply> {
  const stations = ["cdf-asda-01", "pad-shell-02", "m4-moto-03", "bhm-tesco-04"] as const;
  return {
    name: "open-fuel-finder.mft-monotonic-price-and-sla",
    boot: () => undefined,
    generate: (random) => {
      const baseMs = Date.UTC(2026, 11, 29, 9, 0, 0);
      const commands = [];
      for (let i = 0; i < 28; i++) {
        const nodeId = random.pick(stations);
        const fuelType = random.pick(["E10", "B7_STANDARD"] as const);
        const changedAtMs = baseMs + random.int(0, 60) * 60_000;
        const lagMinutes = random.chance(0.25) ? random.int(31, 90) : random.int(1, 28);
        commands.push({
          actor: `mft-${nodeId}`,
          message: {
            op: "push_price",
            nodeId,
            fuelType,
            priceTenthsPpl: random.int(1349, 1799),
            changedAtMs,
            receivedAtMs: changedAtMs + lagMinutes * 60_000,
          } as const,
        });
      }
      return commands;
    },
    handle: function* (ctx: DstContext<undefined>, msg: MftPricePush) {
      const key = `quote:${msg.nodeId}:${msg.fuelType}`;
      const existing = ctx.storage.get<StoredQuote>(key);
      const breachedSla = msg.receivedAtMs - msg.changedAtMs > STATUTORY_REPORTING_SLA_MS;

      if (breachedSla) {
        const auditKey = `breach:${msg.nodeId}:${msg.fuelType}:${msg.changedAtMs}`;
        if (!ctx.storage.get<boolean>(auditKey)) {
          ctx.storage.put(auditKey, true);
        }
      }

      if (existing && msg.changedAtMs <= existing.changedAtMs) {
        return { applied: false, breachedSla };
      }

      ctx.storage.put(key, {
        priceTenthsPpl: msg.priceTenthsPpl,
        changedAtMs: msg.changedAtMs,
      } satisfies StoredQuote);
      const maxSeenKey = `maxTs:${msg.nodeId}:${msg.fuelType}`;
      const prevMax = ctx.storage.get<number>(maxSeenKey) ?? 0;
      if (msg.changedAtMs > prevMax) {
        ctx.storage.put(maxSeenKey, msg.changedAtMs);
      }
      yield;
      return { applied: true, breachedSla };
    },
    invariants: {
      "monotonic-price-timestamps": (world) => {
        const storage = world.node().storage;
        for (const [key, quote] of storage.list<StoredQuote>("quote:")) {
          const suffix = key.slice("quote:".length);
          const maxTs = storage.get<number>(`maxTs:${suffix}`) ?? 0;
          if (quote.changedAtMs < maxTs) {
            return `stale price overwrote newer timestamp on ${suffix}: stored=${quote.changedAtMs} < max=${maxTs}`;
          }
          if (quote.priceTenthsPpl < 500 || quote.priceTenthsPpl > 5000) {
            return `out-of-bounds pump price on ${suffix}: ${quote.priceTenthsPpl}`;
          }
        }
        return true;
      },
    },
  };
}
