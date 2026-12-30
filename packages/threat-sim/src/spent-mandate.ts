import type { MandateOfflineProof } from "@sibylline-labs/mandate";
import { publishScope } from "@open-fuel-finder/fuel-core";
import { describeReply, describeToolReply } from "./replies.ts";
import type { Scenario } from "./scenario.ts";
import { delegate, makeRequestKey, withMandate, type RequestKey } from "./trader.ts";
import { CAP, enrol, forecourtsRequest, makeWorld, OWN, pricesRequest, removeRequest, report, toolRequest } from "./world.ts";

export const spentMandate: Scenario = {
  id: "spent-mandate",
  title: "A mandate ends with its uses or its trader's removal, and a signed request works once",
  async run(host, { control, attack }) {
    const world = await makeWorld(host.start);
    const { trader, key, mandate, asTrader, asOperator, aggregatorWrites } = world;
    const scopes = [publishScope(OWN, CAP)];
    const [tillA, tillB] = [await makeRequestKey(), await makeRequestKey()];
    let minutesAgo = 30;
    /** A price no earlier request has sent, always newer than the last. */
    const nextPrice = (price = 1400) => pricesRequest([report(price, { minutesAgo: (minutesAgo -= 1) })]);
    const send = async (proof: MandateOfflineProof, by: RequestKey, request = nextPrice()) =>
      describeReply(await asTrader(await withMandate(request, proof, by)));

    /** A signed request as a thief on the wire would hold it: it can be sent any number of times. */
    const capture = async (request: Request) => {
      const signed = await withMandate(request, mandate, key);
      const body = await signed.text();
      return () => asTrader(new Request(signed.url, { method: signed.method, headers: signed.headers, body }));
    };
    const oldName = await capture(forecourtsRequest("Old Name"));
    control("a forecourt is described", "200 saved", await describeReply(await oldName()));
    control("then renamed", "200 saved", await send(mandate, key, forecourtsRequest("New Name")));
    const price = await capture(nextPrice());
    control("a price", "200 published", await describeReply(await price()));
    const tool = await capture(
      toolRequest("fuel_submit_mft_price", { reports: [report(1400, { minutesAgo: (minutesAgo -= 1) })] }),
    );
    control("a price over MCP", "tool ok published", await describeToolReply(await tool()));

    let writes = aggregatorWrites();
    attack("the old description sent again", "403 pop_replayed", await describeReply(await oldName()));
    attack("a price sent again", "403 pop_replayed", await describeReply(await price()));
    attack("a price sent again over MCP", "tool error pop_replayed", await describeToolReply(await tool()));
    attack("replays that reached the aggregator", "0", String(aggregatorWrites() - writes));
    const twin = await capture(nextPrice());
    const twins = await Promise.all((await Promise.all([twin(), twin()])).map(describeReply));
    attack("one request sent twice at once", "200 published, 403 pop_replayed", twins.toSorted().join(", "));

    const twoUses = await trader.sign({ scopes, key, maxUses: 2 });
    control("the first of two uses", "200 published", await send(twoUses, key));
    attack("a price over the cap", "403 not_covered", await send(twoUses, key, nextPrice(CAP + 1)));
    control("the second, since a refusal costs none", "200 published", await send(twoUses, key));
    writes = aggregatorWrites();
    attack("a third use of two", "403 exhausted", await send(twoUses, key));
    attack("a third use, handed to a till", "403 exhausted", await send(await delegate(twoUses, key, { scopes, cnf: { jwk: tillA.jwk } }), tillA));

    const shared = await trader.sign({ scopes, key, maxUses: 2 });
    const [forA, forB] = [
      await delegate(shared, key, { scopes, cnf: { jwk: tillA.jwk } }),
      await delegate(shared, key, { scopes, cnf: { jwk: tillB.jwk } }),
    ];
    control("one till's use of a shared mandate", "200 published", await send(forA, tillA));
    control("the other till's", "200 published", await send(forB, tillB));
    attack("two tills passing the trader's own limit", "403 exhausted", await send(forA, tillA));

    const once = { scopes, cnf: { jwk: tillA.jwk }, max_uses: 1, iat: Math.floor(Date.now() / 1000) };
    control("a till given one use", "200 published", await send(await delegate(mandate, key, once), tillA));
    attack("the till's second", "403 exhausted", await send(await delegate(mandate, key, once), tillA));

    control("the operator removes the trader", "200 removed", await describeReply(await asOperator(removeRequest(trader))));
    const before = await world.published();
    writes = aggregatorWrites();
    attack("the removed trader's next price", "403 unknown_trader", await send(mandate, key));
    attack("the removed trader's next description", "403 unknown_trader", await send(mandate, key, forecourtsRequest()));
    await enrol(trader, asOperator);
    attack("a spent mandate after enrolling again", "403 exhausted", await send(twoUses, key));
    attack("a price sent again after enrolling again", "403 pop_replayed", await describeReply(await price()));
    attack("refusals that reached the aggregator", "0", String(aggregatorWrites() - writes));
    attack("the published price", before, await world.published());
    control("a live mandate after enrolling again", "200 published", await send(mandate, key));
  },
};
