import type { MandateOfflineProof } from "@sibylline-labs/mandate";
import { publishScope } from "@open-fuel-finder/fuel-core";
import { describeReply, describeToolReply } from "./replies.ts";
import type { Scenario } from "./scenario.ts";
import { delegate, makeRequestKey, makeTrader, withMandate, type RequestKey } from "./trader.ts";
import { CAP, CLIENTS, makeWorld, OWN, pricesRequest, report, RIVAL, toolRequest, UNSIGNED } from "./world.ts";

const TOOL = "fuel_submit_mft_price";

export const forgedMandate: Scenario = {
  id: "forged-mandate",
  title: "Even with a good token, a price needs a mandate its own trader signed, for that forecourt, price and request",
  async run(host, { control, attack }) {
    const world = await makeWorld(host.start);
    const { trader, key, mandate, asTrader, aggregatorWrites } = world;
    const [stranger, till, thief] = [await makeTrader(CLIENTS.trader, [OWN], trader.memberId), await makeRequestKey(), await makeRequestKey()];
    const send = async (proof: MandateOfflineProof, by: RequestKey, request = pricesRequest([report(1400)]), iat?: number) =>
      asTrader(await withMandate(request, proof, by, iat));

    control("the trader's own price", "200 published", await describeReply(await world.submit(report(1427))));
    const forTill = await delegate(mandate, key, { scopes: [publishScope(OWN, 1500)], cnf: { jwk: till.jwk } });
    control(
      "a till given a lower cap",
      "200 published",
      await describeReply(await send(forTill, till, pricesRequest([report(1429, { minutesAgo: 0 })]))),
    );
    const honestTool = toolRequest(TOOL, { reports: [report(1430, { minutesAgo: 0 })] });
    control("the same over MCP", "tool ok published", await describeToolReply(await send(mandate, key, honestTool)));

    const writesBefore = aggregatorWrites();
    const forged = await stranger.sign({ scopes: [publishScope(OWN, CAP)], key: thief });
    const raised = {
      ...mandate,
      root: { ...mandate.root, request: { ...mandate.root.request, scopes: [publishScope(OWN, 5000)] } },
    };
    const both = await trader.sign({ scopes: [publishScope(OWN, CAP), publishScope(RIVAL, CAP)], key });
    const swapped = await withMandate(pricesRequest([report(1400)]), mandate, key);
    const refusals: readonly (readonly [string, string, () => Promise<Response>])[] = [
      ["no mandate at all", "missing_proof", () => asTrader(pricesRequest([report(1400)]))],
      ["a stranger's passkey under the trader's name", "unknown_trader", () => send(forged, thief)],
      [
        "a stranger's signature under the trader's public key",
        "invalid_signature",
        () => send({ ...forged, root: { ...forged.root, public_key_jwk: trader.publicKey } }, thief),
      ],
      ["a cap raised after signing", "challenge_mismatch", () => send(raised, key)],
      ["a copied mandate without its key", "pop_invalid_signature", () => send(mandate, thief)],
      [
        "a price changed after signing",
        "pop_body_mismatch",
        () => asTrader(new Request(swapped.url, { method: "POST", headers: swapped.headers, body: '{"reports":[' + JSON.stringify(report(1999)) + "]}" })),
      ],
      [
        "a signature lifted from another route",
        "pop_request_mismatch",
        async () => {
          const { headers } = await withMandate(toolRequest(TOOL, { reports: [report(1400)] }), mandate, key);
          return asTrader(new Request(pricesRequest([report(1400)]), { headers }));
        },
      ],
      [
        "a request signed ten minutes ago",
        "pop_expired",
        () => send(mandate, key, undefined, Math.floor(Date.now() / 1000) - 600),
      ],
      [
        "a mandate past its end",
        "expired",
        async () => send(await trader.sign({ scopes: [publishScope(OWN, CAP)], key, expiresIn: -60 }), key),
      ],
      [
        "a passkey signature made for another site",
        "rp_id_mismatch",
        async () =>
          send(await trader.sign({ scopes: [publishScope(OWN, CAP)], key, passkey: { rpId: "phish.example" } }), key),
      ],
      [
        "a rival's forecourt in the trader's own mandate",
        "forecourt_not_enrolled",
        () => send(both, key, pricesRequest([report(1400, { nodeId: RIVAL })])),
      ],
      [
        "a forecourt the mandate leaves out",
        "not_covered",
        () => send(mandate, key, pricesRequest([report(1400, { nodeId: UNSIGNED })])),
      ],
      ["a price over the cap", "not_covered", () => send(mandate, key, pricesRequest([report(CAP + 1)]))],
      ["a till over its own lower cap", "not_covered", () => send(forTill, till, pricesRequest([report(1501)]))],
      [
        "one good price hiding one outside the mandate",
        "not_covered",
        () => send(mandate, key, pricesRequest([report(1400), report(1400, { nodeId: UNSIGNED })])),
      ],
      [
        "a delegation signed by a key the mandate never named",
        "invalid_signature",
        async () => {
          const theirs = await stranger.sign({ scopes: [publishScope(OWN, CAP)], key: thief });
          const link = await delegate(theirs, thief, { scopes: [publishScope(OWN, CAP)], cnf: { jwk: thief.jwk } });
          return send({ ...mandate, links: link.links }, thief);
        },
      ],
    ];
    for (const [name, reason, request] of refusals) {
      attack(name, `403 ${reason}`, await describeReply(await request()));
    }
    const forgedTool = toolRequest(TOOL, { reports: [report(1400)] });
    attack("a forgery over MCP", "tool error unknown_trader", await describeToolReply(await send(forged, thief, forgedTool)));
    attack("calls that reached the aggregator", "0", String(aggregatorWrites() - writesBefore));
    attack("the published price", "1430", await world.published());
  },
};
