import { defineDoor, defineDurableObject, defineService } from "@sibylline-labs/pragma";
import { DomainWorker, OrgTenant } from "@sibylline-labs/pragma/arch";
import { FuelSearchQuery } from "../../pragma.ts";

export default defineService("open-fuel-finder-search", {
  archetype: DomainWorker,
  tenant: OrgTenant,
  owns: {
    objects: [FuelSearchQuery],
    durableObjects: [
      defineDurableObject({ binding: "SpatialTileIndex", className: "SpatialTileIndex", jurisdiction: "us" }),
    ],
  },
  doors: {
    nearby: defineDoor({
      door: "srn:door:open-fuel-finder-search/nearby",
      entrypoint: "SearchEntrypoint",
      accepts: ["srn:obj:fuel/query#raw"],
      allowedCallers: ["open-fuel-finder-gateway"],
    }),
  },
});
