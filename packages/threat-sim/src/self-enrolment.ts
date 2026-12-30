import { publishScope } from "@open-fuel-finder/fuel-core";
import { describeReply } from "./replies.ts";
import type { Scenario } from "./scenario.ts";
import { makeRequestKey, makeTrader, withMandate } from "./trader.ts";
import {
  CAP,
  changeRequest,
  CLIENTS,
  enrolRequest,
  makeWorld,
  OWN,
  pricesRequest,
  removeRequest,
  report,
  RIVAL,
  withToken,
} from "./world.ts";

export const selfEnrolment: Scenario = {
  id: "self-enrolment",
  title: "Only the operator says who may trade, and where",
  async run(host, { control, attack }) {
    const world = await makeWorld(host.start);
    const { gateway, trader, key, asTrader, asOperator, tokenFor } = world;
    const stranger = await makeTrader(CLIENTS.trader, [OWN]);
    const everywhere = await trader.sign({ scopes: [publishScope(OWN, CAP), publishScope(RIVAL, CAP)], key });
    const priceAt = async (nodeId: string) =>
      describeReply(await asTrader(await withMandate(pricesRequest([report(1400, { nodeId })]), everywhere, key)));

    const requests = [
      { does: "enrolling a stranger", request: () => enrolRequest(stranger) },
      { does: "adding a rival's forecourt", request: () => changeRequest(trader, { add: [RIVAL] }) },
      { does: "removing a trader", request: () => removeRequest(trader) },
    ];
    const tokens = [
      { by: "nobody", token: null, refusal: "401 invalid_token" },
      { by: "the trader itself", token: await tokenFor(CLIENTS.trader), refusal: "403 scope_denied" },
      { by: "a price reader", token: await tokenFor(CLIENTS.reader), refusal: "403 scope_denied" },
    ];
    for (const { does, request } of requests) {
      for (const { by, token, refusal } of tokens) {
        const reply = await gateway(token === null ? request() : withToken(request(), token));
        attack(`${does}, by ${by}`, refusal, await describeReply(reply));
      }
    }
    attack("a price at the rival's forecourt", "403 forecourt_not_enrolled", await priceAt(RIVAL));
    control("a price at the trader's own", "200 published", await priceAt(OWN));

    const asSelf = await withMandate(pricesRequest([report(1300, { minutesAgo: 0 })]), world.mandate, key);
    attack("a price sent with the operator's token", "403 scope_denied", await describeReply(await asOperator(asSelf)));
    const samePasskey = enrolRequest({ ...trader, memberId: stranger.memberId });
    attack("one passkey enrolled as two traders", "409 conflict", await describeReply(await asOperator(samePasskey)));

    control("the operator enrols the stranger", "200 enrolled", await describeReply(await asOperator(enrolRequest(stranger))));
    const theirs = await stranger.sign({ scopes: [publishScope(OWN, CAP)], key: await makeRequestKey() });
    attack(
      "a trader's mandate sent under another's name",
      "403 invalid_signature",
      await describeReply(
        await asTrader(
          await withMandate(
            pricesRequest([report(1300)]),
            { ...theirs, root: { ...theirs.root, public_key_jwk: trader.publicKey } },
            key,
          ),
        ),
      ),
    );
    control("the operator takes a forecourt back", "200", await describeReply(await asOperator(changeRequest(trader, { remove: [OWN] }))));
    attack("a price at the forecourt taken back", "403 forecourt_not_enrolled", await priceAt(OWN));
    attack("the published price", "1400", await world.published());
  },
};
