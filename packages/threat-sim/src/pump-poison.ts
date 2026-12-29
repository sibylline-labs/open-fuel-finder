import { parsePumpPrice, publishScope } from "@open-fuel-finder/fuel-core";
import { describeOutcomes, describeReply, describeToolReply } from "./replies.ts";
import type { Scenario } from "./scenario.ts";
import { withMandate } from "./trader.ts";
import { makeWorld, OWN, pricesRequest, report, toolRequest } from "./world.ts";

/** 9999.9p per litre. */
const POISON = 99_999;

export const pumpPoison: Scenario = {
  id: "pump-poison",
  title: "A 9999.9p slip of the finger is stopped at every layer",
  async run(host, { control, attack }) {
    const world = await makeWorld(host.start);
    const { asTrader, mandate, key, aggregatorWrites } = world;
    control("a real price", "200 published", await describeReply(await world.submit(report(1427))));
    control("142.7p in a v1.3 page", "1427", String(parsePumpPrice("0142.7000")));

    const writesBefore = aggregatorWrites();
    attack("over REST", "400 invalid_request_body", await describeReply(await world.submit(report(POISON))));
    const tool = toolRequest("fuel_submit_mft_price", { reports: [report(POISON)] });
    attack(
      "over MCP",
      "tool error invalid arguments",
      await describeToolReply(await asTrader(await withMandate(tool, mandate, key))),
    );
    const boundless = await world.trader.sign({ scopes: [publishScope(OWN, POISON)], key });
    attack(
      "a mandate signed for 9999.9p",
      "403 scope_unregistered",
      await describeReply(await asTrader(await withMandate(pricesRequest([report(1427)]), boundless, key))),
    );
    attack("calls that reached the aggregator", "0", String(aggregatorWrites() - writesBefore));

    const { reportedAt, pumpChangedAt, ...poisoned } = report(POISON, { minutesAgo: 0 });
    const direct = await world.submitDirect({
      mandates: [{ mandateId: "got-past-the-gateway", nodeId: OWN, maxPplTenths: POISON }],
      reports: [{ ...poisoned, reportedAtMs: Date.parse(reportedAt), pumpChangedAtMs: Date.parse(pumpChangedAt) }],
    });
    attack(
      "straight to the aggregator",
      "refused price-out-of-bounds",
      direct.ok ? describeOutcomes(direct.value) : "failed",
    );
    attack("9999.9p in a v1.3 page", "null", String(parsePumpPrice("9999.9000")));
    attack("the published price", "1427", await world.published());
  },
};
