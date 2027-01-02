import { defineClient, defineDoor, defineService } from "@sibylline-labs/pragma";
import { Bff } from "@sibylline-labs/pragma/arch";

// @pragma-allow arch-ingress-forbidden: no custom domain deployed yet; workersDev and previewUrls are false so nothing reaches it until a hostname is declared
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
