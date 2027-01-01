import { defineDoor, defineDurableObject, defineService } from "@sibylline-labs/pragma";
import { OrgTenant } from "@sibylline-labs/pragma/arch";
import { FinancialWorker } from "@sibylline-labs/pragma/finance";
import { ForecourtPriceSubmission } from "../../pragma.ts";

export default defineService("open-fuel-finder-aggregator", {
  archetype: FinancialWorker,
  tenant: OrgTenant,
  owns: {
    objects: [ForecourtPriceSubmission],
    durableObjects: [
      defineDurableObject({ binding: "ForecourtRegistry", className: "ForecourtRegistry", jurisdiction: "us" }),
    ],
  },
  doors: {
    submit: defineDoor({
      door: "srn:door:open-fuel-finder-aggregator/submit",
      entrypoint: "AggregatorEntrypoint",
      methods: ["register", "submit"],
      accepts: ["srn:obj:fuel/submission#received", "srn:obj:fuel/mandate#verified"],
      allowedCallers: ["open-fuel-finder-gateway"],
      money: true,
      mandateScope: { family: "fuel:mft:publish", predicates: ["max_ppl_tenths", "node_id"] },
    }),
    snapshot: defineDoor({
      door: "srn:door:open-fuel-finder-aggregator/snapshot",
      entrypoint: "SnapshotEntrypoint",
      accepts: ["srn:obj:fuel/query#raw"],
      allowedCallers: ["open-fuel-finder-gateway"],
    }),
    audit: defineDoor({
      door: "srn:door:open-fuel-finder-aggregator/audit",
      entrypoint: "AuditEntrypoint",
      methods: ["breaches", "prune"],
      accepts: ["srn:obj:fuel/api-access#verified"],
      allowedCallers: ["open-fuel-finder-gateway"],
    }),
  },
});
