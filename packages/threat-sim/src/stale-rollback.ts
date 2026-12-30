import { describeReply } from "./replies.ts";
import type { Scenario } from "./scenario.ts";
import { withMandate } from "./trader.ts";
import { makeWorld, pricesRequest, report, type Report } from "./world.ts";

export const staleRollback: Scenario = {
  id: "stale-rollback",
  title: "An older report never replaces a newer price, however validly it is signed",
  async run(host, { control, attack }) {
    const world = await makeWorld(host.start);
    const send = async (...reports: readonly Report[]) => describeReply(await world.submit(...reports));
    const earlyReport = report(1390, { minutesAgo: 20 });
    const early = await withMandate(pricesRequest([earlyReport]), world.mandate, world.key);
    const captured = { method: "POST", headers: early.headers, body: await early.text() };
    const sendEarly = async () => describeReply(await world.asTrader(new Request(early.url, captured)));
    control("an early price", "200 published", await sendEarly());
    const current = report(1427, { minutesAgo: 5 });
    control("a newer price", "200 published", await send(current));

    attack("the early request sent again", "403 pop_replayed", await sendEarly());
    attack("the early report signed again", "200 duplicate", await send(earlyReport));
    attack("an older report", "200 superseded", await send(report(1300, { minutesAgo: 15 })));
    attack(
      "a second price for the same moment",
      "200 refused conflicting-report",
      await send({ ...current, priceTenthsPpl: 1300 }),
    );
    attack(
      "a report from an hour ahead, to outrank the rest",
      "200 refused timestamp-in-future",
      await send(report(1300, { minutesAgo: -60 })),
    );
    attack("the published price", "1427", await world.published());
  },
};
