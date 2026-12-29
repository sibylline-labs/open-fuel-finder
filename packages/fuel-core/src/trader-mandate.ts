/** The authority a motor fuel trader signs with Mandate, shared by those who sign it and those who check it. */
import { printScope, type MandateRegistry } from "@sibylline-labs/mandate";

/** The one verb a trader signs, limited to a price cap and a forecourt. The cap's range is `tenthsPpl`'s. */
export const FUEL_MANDATES: MandateRegistry = {
  "fuel:mft_publish": {
    params: {
      max_ppl_tenths: { type: "int", required: true, min: 500, max: 5000 },
      node_id: { type: "enum", required: true },
    },
    role_eligible: false,
    enforcement_locus: "server",
    move_grace: null,
    internal: false,
    defaults: {},
    template: "Publish pump prices up to {max_ppl_tenths} tenths of a penny per litre at forecourt {node_id}",
  },
};

/** The scope to sign for publishing prices up to a cap at one forecourt. */
export const publishScope = (nodeId: string, maxPplTenths: number): string =>
  printScope({
    domain: "fuel",
    action: "mft_publish",
    params: [
      ["max_ppl_tenths", String(maxPplTenths)],
      ["node_id", nodeId],
    ],
  });
