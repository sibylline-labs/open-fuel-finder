import { signCompactEs256Jws } from "@sibylline-labs/mandate";
import { describeReply, describeToolReply } from "./replies.ts";
import type { Scenario } from "./scenario.ts";
import { makeRequestKey, withMandate } from "./trader.ts";
import { CLIENTS, forecourtsRequest, makeWorld, pricesRequest, report, toolRequest, withToken, WRITE_SCOPE } from "./world.ts";

/** The three ways a trader can write. A tool call is refused inside its reply, so it shows no HTTP status. */
const WRITES = [
  { path: "prices", request: () => pricesRequest([report(1400)]), describe: describeReply, isTool: false },
  { path: "forecourts", request: () => forecourtsRequest(), describe: describeReply, isTool: false },
  {
    path: "MCP",
    request: () => toolRequest("fuel_submit_mft_price", { reports: [report(1400)] }),
    describe: describeToolReply,
    isTool: true,
  },
];

export const tokenlessMandate: Scenario = {
  id: "tokenless-mandate",
  title: "A good mandate is not enough: the trader's own write token must come with it",
  async run(host, { control, attack }) {
    const world = await makeWorld(host.start);
    const { gateway, mandate, key, tokenFor, aggregatorWrites } = world;
    control("a token and a mandate", "200 published", await describeReply(await world.submit(report(1427))));
    const token = await tokenFor(CLIENTS.trader);

    const writesBefore = aggregatorWrites();
    const now = Math.floor(Date.now() / 1000);
    const issuer = "open-fuel-finder-gateway";
    const forged = await signCompactEs256Jws(
      { iss: issuer, aud: issuer, sub: CLIENTS.trader, scope: WRITE_SCOPE, iat: now, exp: now + 3600 },
      (await makeRequestKey()).privateKey,
      { typ: "at+jwt", kid: "v1" },
    );
    const tokens = [
      { name: "no token", token: null, status: 401, code: "invalid_token" },
      { name: "a token signed by another key", token: forged, status: 401, code: "invalid_token" },
      { name: "a read-only token", token: await tokenFor(CLIENTS.reader), status: 403, code: "scope_denied" },
      {
        name: "a rival trader's write token",
        token: await tokenFor(CLIENTS.rival),
        status: 403,
        code: "token_of_another_client",
      },
    ];
    for (const { path, request, describe, isTool } of WRITES) {
      const refused = (status: number, code: string) => `${isTool ? "tool error" : status} ${code}`;
      for (const { name, token: sent, status, code } of tokens) {
        const signed = await withMandate(request(), mandate, key);
        const reply = await gateway(sent === null ? signed : withToken(signed, sent));
        attack(`${name}, to ${path}`, refused(status, code), await describe(reply));
      }
      const unsigned = await gateway(withToken(request(), token));
      attack(`a token and no mandate, to ${path}`, refused(403, "missing_proof"), await describe(unsigned));
    }
    attack("calls that reached the aggregator", "0", String(aggregatorWrites() - writesBefore));
    attack("the published price", "1427", await world.published());
  },
};
