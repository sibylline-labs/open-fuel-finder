import { Hera } from "@sibylline-labs/hera";
import { defineClient, defineDoor } from "@sibylline-labs/hera/v1/descriptors";

export const appDoor = defineDoor({
  door: "srn:door:open-fuel-finder-web/app",
  accepts: ["srn:obj:fuel/query#raw"],
  open: { because: "public UK Fuel Finder motorist & CMA transparency portal" },
});

export const gatewayClient = defineClient({
  to: "srn:door:open-fuel-finder-gateway/api",
  in: ["srn:obj:fuel/query#raw"],
});

export default Hera.worker(
  {
    fetch() {
      return new Response("Open Fuel Finder — Reference Aggregator (DESNZ ocds-h6vhtk-06e122)", {
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    },
  },
  { service: "open-fuel-finder-web" },
);
