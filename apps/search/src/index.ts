import { Hera } from "@sibylline-labs/hera";
import { defineDoor } from "@sibylline-labs/hera/v1/descriptors";

export const nearbyDoor = defineDoor({
  door: "srn:door:open-fuel-finder-search/nearby",
  accepts: ["srn:obj:fuel/query#raw"],
  open: { because: "public OGL3 UK road fuel price and detour-adjusted savings search" },
});

export default Hera.worker(
  {
    fetch() {
      return Response.json({ ok: true, service: "open-fuel-finder-search", grades: ["E10", "E5", "B7_STANDARD", "B7_PREMIUM", "B10", "HVO"] });
    },
  },
  { service: "open-fuel-finder-search" },
);
