import { defineDoor, defineDurableObject, defineObject, defineService } from "@sibylline-labs/pragma";
import { DomainWorker, OrgTenant } from "@sibylline-labs/pragma/arch";
import { FuelSearchQuery } from "../../pragma.ts";

export const ForecourtListing = defineObject({
  id: "srn:obj:fuel/listing",
  domain: "fuel",
  states: { raw: "entry" },
});

export default defineService("open-fuel-finder-search", {
  archetype: DomainWorker,
  tenant: OrgTenant,
  owns: {
    objects: [FuelSearchQuery, ForecourtListing],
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
    index: defineDoor({
      door: "srn:door:open-fuel-finder-search/index",
      entrypoint: "IndexEntrypoint",
      accepts: ["srn:obj:fuel/listing#raw"],
      allowedCallers: ["open-fuel-finder-feed-ingest"],
    }),
  },
});
