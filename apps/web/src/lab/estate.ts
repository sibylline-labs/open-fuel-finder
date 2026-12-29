/** The architecture graph, read by Pragma from the repository's own `pragma.ts` files. */
import { EROSIONS } from "@open-fuel-finder/threat-sim/boundary-erosion";
import {
  inspectV2,
  parseV2Workspace,
  verifyVirtualRepo,
  type VirtualRepo,
} from "@sibylline-labs/pragma/browser";

export type ErosionId = (typeof EROSIONS)[number]["id"];
export const EROSION_IDS: readonly ErosionId[] = EROSIONS.map(({ id }) => id);

export interface GraphNode {
  readonly name: string;
  readonly archetype: string;
  readonly column: number;
  readonly row: number;
  readonly hasError: boolean;
  /** What `pragma inspect` prints for the service. */
  readonly summary: string;
}

export interface GraphEdge {
  readonly from: string;
  readonly to: string;
  /** The client as `pragma.ts` names it. */
  readonly client: string;
  readonly isForbidden: boolean;
}

export interface EstateFinding {
  readonly slug: string;
  readonly service: string;
  readonly message: string;
  readonly fix: string;
}

export interface EstateView {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  readonly errors: readonly EstateFinding[];
  readonly warnings: number;
}

/** Applies one edit. An edit whose text is gone would show a boundary holding that was never tested. */
function erode(repo: VirtualRepo, id: ErosionId): VirtualRepo {
  const edit = EROSIONS.find((erosion) => erosion.id === id);
  const source = edit && repo[edit.path];
  const eroded = edit && source?.replace(edit.from, edit.to);
  if (!edit || eroded === undefined || eroded === source) throw new Error(`The edit "${id}" no longer applies`);
  return { ...repo, [edit.path]: eroded };
}

const serviceOf = (srn: string) => /^srn:door:([^/]+)\//.exec(srn)?.[1];

export function viewEstate(files: VirtualRepo, erosion: ErosionId | null): EstateView {
  const repo = erosion === null ? files : erode(files, erosion);
  const workspace = parseV2Workspace(repo);
  const { errors, warnings } = verifyVirtualRepo(repo);
  const edges = workspace.services.flatMap((service) =>
    service.clients.flatMap((client): GraphEdge[] => {
      const to = serviceOf(client.to);
      if (to === undefined) return [];
      const isForbidden = errors.some(
        ({ service: name, symbol }) => name === service.name && (symbol === client.key || symbol === client.to),
      );
      return [{ from: service.name, to, client: client.key, isForbidden }];
    }),
  );
  const names = workspace.services.map(({ name }) => name);
  // Laid out by the boundaries as committed, so an edit moves no box.
  const columns = columnsOf(names, erosion === null ? edges : viewEstate(files, null).edges);
  const filled = new Map<number, number>();
  const nodes = workspace.services.map((service): GraphNode => {
    const column = columns.get(service.name) ?? 0;
    const row = filled.get(column) ?? 0;
    filled.set(column, row + 1);
    return {
      name: service.name,
      archetype: service.archetypeRef?.name ?? "",
      column,
      row,
      hasError: errors.some((error) => error.service === service.name),
      summary: inspectV2(workspace, service.name) ?? "",
    };
  });
  return { nodes, edges, errors, warnings: warnings.length };
}

/** Each service one column right of its furthest caller. The passes are counted, so a call cycle still ends. */
function columnsOf(names: readonly string[], edges: readonly GraphEdge[]): ReadonlyMap<string, number> {
  const columns = new Map(names.map((name) => [name, 0]));
  for (let pass = 0; pass < names.length; pass++) {
    for (const { from, to } of edges) {
      columns.set(to, Math.max(columns.get(to) ?? 0, (columns.get(from) ?? 0) + 1));
    }
  }
  return columns;
}
