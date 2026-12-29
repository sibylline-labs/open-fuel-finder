import { defineClient, defineDoor, defineService } from "@sibylline-labs/pragma";
import { Bff } from "@sibylline-labs/pragma/arch";

export default defineService("open-fuel-finder-web", {
  archetype: Bff,
  doors: {
    app: defineDoor({
      door: "srn:door:open-fuel-finder-web/app",
      exposure: "public",
      accepts: ["srn:obj:fuel/query#raw"],
    }),
  },
  clients: {
    gateway: defineClient({
      to: "srn:door:open-fuel-finder-gateway/api",
      via: "binding",
    }),
  },
});
