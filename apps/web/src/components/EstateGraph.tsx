import { useState } from "react";
import { useLocale } from "../i18n/index.tsx";
import { EROSION_IDS, viewEstate, type ErosionId, type EstateView, type GraphEdge, type GraphNode } from "../lab/estate.ts";
import { SelectField } from "./ui.tsx";

const BOX = { width: 196, height: 72, gapX: 72, gapY: 56, margin: 24 } as const;

const shortName = (name: string) => name.replace("open-fuel-finder-", "");

export function EstateGraph({ files }: { readonly files: Readonly<Record<string, string>> }) {
  const { t } = useLocale();
  const [edit, setEdit] = useState<ErosionId | "none">("none");
  const [chosen, setChosen] = useState("open-fuel-finder-web");
  const view = viewEstate(files, edit === "none" ? null : edit);
  const inside = view.nodes.find(({ name }) => name === chosen) ?? view.nodes[0];
  return (
    <div className="grid items-start gap-10 lg:grid-cols-2">
      <div className="min-w-0 lg:col-span-2">
        <Drawing view={view} />
        <ul className="sr-only">
          {view.edges.map(({ from, to, client }) => (
            <li key={`${from} ${client}`}>{t("graph.calls", { from: shortName(from), to: shortName(to) })}</li>
          ))}
        </ul>
      </div>
      <div className="min-w-0 space-y-5">
        <SelectField<ErosionId | "none">
          label={t("graph.edit")}
          value={edit}
          options={[
            { value: "none", label: t("graph.edit.none") },
            ...EROSION_IDS.map((id) => ({ value: id, label: t(`graph.edit.${id}`) })),
          ]}
          onPick={setEdit}
        />
        <Verdict view={view} />
      </div>
      <div className="min-w-0 space-y-5">
        <SelectField
          label={t("graph.service")}
          value={inside?.name ?? ""}
          options={view.nodes.map(({ name }) => ({ value: name, label: shortName(name) }))}
          onPick={setChosen}
        />
        <pre
          role="region"
          tabIndex={0}
          aria-label={t("graph.service")}
          className="whitespace-pre-wrap break-words rounded-2xl bg-sunken p-4 text-sm leading-relaxed"
        >
          {inside?.summary}
        </pre>
      </div>
    </div>
  );
}

function Verdict({ view: { errors, warnings } }: { readonly view: EstateView }) {
  const { t } = useLocale();
  return (
    <div role="status">
      <p className={`text-xl font-semibold ${errors.length > 0 ? "text-danger" : "text-accent"}`}>
        {errors.length === 0
          ? t("graph.clean")
          : t(errors.length === 1 ? "graph.broken.one" : "graph.broken.other", { count: errors.length })}
      </p>
      {errors.length === 0 ? <p className="mt-1 text-ink-2">{t("graph.warnings", { count: warnings })}</p> : null}
      <ul className="mt-3 space-y-4">
        {errors.map(({ slug, message, fix }) => (
          <li key={slug + message} className="text-sm">
            <p className="font-mono font-semibold">{slug}</p>
            <p lang="en-GB" className="mt-1">
              {message}
            </p>
            <p className="mt-1 text-ink-2">
              {t("graph.fix")}: <span lang="en-GB">{fix}</span>
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Drawing({ view: { nodes, edges } }: { readonly view: EstateView }) {
  const { t } = useLocale();
  const columns = Math.max(...nodes.map(({ column }) => column)) + 1;
  const rowsIn = (column: number) => nodes.filter((node) => node.column === column).length;
  const rows = Math.max(...nodes.map(({ column }) => rowsIn(column)));
  const pitch = BOX.height + BOX.gapY;
  const place = ({ column, row }: GraphNode) => ({
    x: BOX.margin + column * (BOX.width + BOX.gapX),
    // Each column is centred, so most calls that skip a column pass between its boxes.
    y: BOX.margin + BOX.gapY + ((rows - rowsIn(column)) * pitch) / 2 + row * pitch,
  });
  const spots = new Map(nodes.map((node) => [node.name, place(node)]));
  const width = 2 * BOX.margin + columns * (BOX.width + BOX.gapX) - BOX.gapX;
  const height = 2 * BOX.margin + rows * pitch;
  // Several doors on one Worker draw as one line.
  const lines = new Map<string, GraphEdge>();
  for (const edge of edges) {
    const key = `${edge.from} ${edge.to}`;
    if (edge.isForbidden || !lines.has(key)) lines.set(key, edge);
  }
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t("graph.figure")}>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={t("graph.figure")} className="w-full min-w-[44rem]">
        <defs>
          {[false, true].map((isForbidden) => (
            <marker
              key={String(isForbidden)}
              id={isForbidden ? "arrow-forbidden" : "arrow"}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto"
            >
              <path d="M0 1 10 5 0 9Z" className={isForbidden ? "fill-danger" : "fill-ink-2"} />
            </marker>
          ))}
        </defs>
        {[...lines].map(([key, { from, to, isForbidden }]) => {
          const start = spots.get(from);
          const end = spots.get(to);
          return start && end ? (
            <path
              key={key}
              d={curve(start, end, [...spots.values()])}
              fill="none"
              markerEnd={`url(#${isForbidden ? "arrow-forbidden" : "arrow"})`}
              className={isForbidden ? "stroke-danger" : "stroke-ink-2"}
              strokeWidth={isForbidden ? 3 : 1.75}
              strokeDasharray={isForbidden ? "7 5" : undefined}
            />
          ) : null;
        })}
        {nodes.map((node) => {
          const { x, y } = place(node);
          return (
            <g key={node.name} transform={`translate(${x} ${y})`}>
              <rect
                width={BOX.width}
                height={BOX.height}
                rx="12"
                strokeWidth={node.hasError ? 3 : 1.5}
                className={`fill-raised ${node.hasError ? "stroke-danger" : "stroke-field"}`}
              />
              <text x="16" y="31" className="fill-ink font-mono text-[17px] font-semibold">
                {shortName(node.name)}
              </text>
              <text x="16" y="54" className="fill-ink-2 text-[14px]">
                {node.archetype}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

interface Spot {
  readonly x: number;
  readonly y: number;
}

/** Side to side for neighbours; over the top when the straight way would cross a box. */
function curve(from: Spot, to: Spot, boxes: readonly Spot[]): string {
  const half = BOX.height / 2;
  const isForward = to.x > from.x;
  const [left, right] = isForward ? [from.x, to.x] : [to.x, from.x];
  const skipsColumn = right - left > BOX.width + BOX.gapX;
  const isInTheWay = ({ x, y }: Spot) => x > left && x < right && Math.abs(y - from.y) < BOX.height;
  if (skipsColumn && (to.y !== from.y || boxes.some(isInTheWay))) {
    const top = Math.min(from.y, to.y) - BOX.gapY;
    return `M${from.x + BOX.width / 2} ${from.y}C${from.x + BOX.width / 2} ${top} ${to.x + BOX.width / 2} ${top} ${to.x + BOX.width / 2} ${to.y}`;
  }
  const startX = isForward ? from.x + BOX.width : from.x;
  const endX = isForward ? to.x : to.x + BOX.width;
  const middle = (startX + endX) / 2;
  return `M${startX} ${from.y + half}C${middle} ${from.y + half} ${middle} ${to.y + half} ${endX} ${to.y + half}`;
}
