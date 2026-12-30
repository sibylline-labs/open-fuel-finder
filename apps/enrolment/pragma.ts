import { defineDoor, defineDurableObject, defineObject, defineService } from "@sibylline-labs/pragma";
import { DomainWorker, OrgTenant } from "@sibylline-labs/pragma/arch";

export const TraderEnrolment = defineObject({
  id: "srn:obj:fuel/enrolment",
  domain: "fuel",
  states: { submitted: "entry" },
});

export default defineService("open-fuel-finder-enrolment", {
  archetype: DomainWorker,
  tenant: OrgTenant,
  owns: {
    objects: [TraderEnrolment],
    durableObjects: [
      defineDurableObject({ binding: "TraderRegister", className: "TraderRegister", jurisdiction: "us" }),
    ],
  },
  doors: {
    admit: defineDoor({
      door: "srn:door:open-fuel-finder-enrolment/admit",
      entrypoint: "AdmissionEntrypoint",
      accepts: ["srn:obj:fuel/api-access#verified"],
      allowedCallers: ["open-fuel-finder-gateway"],
    }),
    operate: defineDoor({
      door: "srn:door:open-fuel-finder-enrolment/operate",
      entrypoint: "OperatorEntrypoint",
      accepts: ["srn:obj:fuel/enrolment#submitted", "srn:obj:fuel/api-access#verified"],
      allowedCallers: ["open-fuel-finder-gateway"],
    }),
  },
});
