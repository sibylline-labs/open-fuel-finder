import { describeReply } from "./replies.ts";
import type { Scenario } from "./scenario.ts";
import { makeWorld, report } from "./world.ts";

const RULE = "no-float-currency-literal";

/** One line of drift in each place that handles a price. */
const DRIFT = [
  ["apps/gateway/src/planted.ts", "export const pounds = (pence: number) => pence / 100;"],
  ["apps/aggregator/src/planted.ts", "export const pence = (pounds: number) => Math.round(pounds * 100);"],
  ["apps/search/src/planted.ts", "export const pounds = (pence: number) => pence * 0.01;"],
  ["apps/feed-ingest/src/planted.ts", "export const ppl = (wire: string) => Number.parseFloat(wire);"],
  ["packages/fuel-core/src/planted.ts", "export const label = (ppl: number) => ppl.toFixed(1);"],
  ["apps/web/src/components/Planted.tsx", "export const Total = ({ pence }: { pence: number }) => <b>{pence / 100}</b>;"],
] as const;

export const floatDrift: Scenario = {
  id: "float-drift",
  title: "No price passes through floating point, on the wire or in the source",
  async run(host, { control, attack }) {
    const world = await makeWorld(host.start);
    control("a whole number of tenths", "200 published", await describeReply(await world.submit(report(1427))));
    control(
      "whole-number source",
      "clean",
      (await host.lintSource("apps/gateway/src/planted.ts", "export const tenths = (ppl: number) => ppl % 10;")).join() ||
        "clean",
    );
    for (const price of [1427.5, 1427.0000000000002]) {
      attack(`${price} on the wire`, "400 invalid_request_body", await describeReply(await world.submit(report(price))));
    }
    for (const [path, source] of DRIFT) {
      const rule = path.endsWith(".tsx") ? `${RULE}-tsx` : RULE;
      attack(`${source.slice(source.indexOf("=>") + 3)} in ${path}`, rule, (await host.lintSource(path, source)).join());
    }
    attack("the published price", "1427", await world.published());
  },
};
