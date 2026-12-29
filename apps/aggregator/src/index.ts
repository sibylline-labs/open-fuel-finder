import { Hera } from "@sibylline-labs/hera";
import { defineDoor } from "@sibylline-labs/hera/v1/descriptors";

export const submitDoor = defineDoor({
  door: "srn:door:open-fuel-finder-aggregator/submit",
  accepts: ["srn:obj:fuel/mandate#verified"],
});

export default Hera.worker(
  {
    fetch() {
      return Response.json({ ok: true, service: "open-fuel-finder-aggregator", slaMinutes: 30 });
    },
  },
  { service: "open-fuel-finder-aggregator" },
);
