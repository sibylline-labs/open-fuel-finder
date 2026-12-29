import { defineEstate, defineObject } from "@sibylline-labs/pragma";
import { ArchPropertyPack } from "@sibylline-labs/pragma/arch";
import { FinancePropertyPack } from "@sibylline-labs/pragma/finance";

export const FuelSearchQuery = defineObject({
  id: "srn:obj:fuel/query",
  domain: "fuel",
  states: { raw: "entry", ranked: "minted" },
});

export const ForecourtPriceSubmission = defineObject({
  id: "srn:obj:fuel/submission",
  domain: "fuel",
  states: { received: "entry", published: "minted" },
});

export const TraderMandate = defineObject({
  id: "srn:obj:fuel/mandate",
  domain: "fuel",
  states: { presented: "entry", verified: "minted" },
});

export const ApiAccess = defineObject({
  id: "srn:obj:fuel/api-access",
  domain: "fuel",
  states: { presented: "entry", verified: "minted" },
});

export const SlaBreachEvent = defineObject({
  id: "srn:obj:fuel/breach-event",
  domain: "fuel",
  states: { raw: "entry", recorded: "minted" },
});

export default defineEstate({
  name: "open-fuel-finder",
  packs: [ArchPropertyPack, FinancePropertyPack],
});
