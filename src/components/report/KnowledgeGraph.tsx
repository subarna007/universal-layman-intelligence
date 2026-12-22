"use client";

import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Graph } from "@/lib/schemas/report";
import { useDeepSearch } from "./report-context";
import { SectionHeading } from "./SectionHeading";

const W = 720;
const H = 440;
const CX = W / 2;
const CY = H / 2;

interface Placed {
  id: string;
  label: string;
  detail: string;
  x: number;
  y: number;
  center: boolean;
  lines: string[];
}

/** Wrap a label into at most two lines of ~16 characters. */
export function wrapLabel(label: string, max = 16): string[] {
  const words = label.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if ((line + " " + w).trim().length > max && line) {
      lines.push(line);
      line = w;
    } else {
      line = (line + " " + w).trim();
    }
  }
  if (line) lines.push(line);
  if (lines.length > 2) return [lines[0]!, `${lines.slice(1).join(" ").slice(0, max - 1)}…`];
  return lines;
}

/** Core subject in the centre, everything else evenly on an ellipse around it. */
export function layoutGraph(graph: Graph): Placed[] {
  const [first, ...rest] = graph.nodes;
  if (!first) return [];
  const placed: Placed[] = [{ ...first, x: CX, y: CY, center: true, lines: wrapLabel(first.label) }];
  const rx = 268;
  const ry = 158;
  rest.forEach((n, i) => {
    const angle = -Math.PI / 2 + (i / rest.length) * Math.PI * 2;
    placed.push({ ...n, x: CX + rx * Math.cos(angle), y: CY + ry * Math.sin(angle), center: false, lines: wrapLabel(n.label) });
  });
  return placed;
}

const boxOf = (n: Placed) => ({ w: n.center ? 164 : 138, h: n.lines.length > 1 ? 50 : 36 });

/** A line to or from the centre is straight; one between outer boxes bows around the centre. */
export function routeEdge(a: Placed, b: Placed): { d: string; labelX: number; labelY: number } {
  let cx = (a.x + b.x) / 2;
  let cy = (a.y + b.y) / 2;
  if (!a.center && !b.center) {
    let ox = cx - CX;
    let oy = cy - CY;
    const dist = Math.hypot(ox, oy);
    if (dist < 1) {
      // Opposite boxes: go round the side.
      ox = -(b.y - a.y);
      oy = b.x - a.x;
    }
    const len = Math.hypot(ox, oy) || 1;
    const push = Math.max(24, 230 - dist * 1.4);
    cx += (ox / len) * push;
    cy += (oy / len) * push;
  }
  // Stop at the edge of the target box, so the arrowhead is never hidden under it.
  const dx = cx - b.x;
  const dy = cy - b.y;
  const { w, h } = boxOf(b);
  const reach = Math.min(1, Math.min((w / 2 + 3) / (Math.abs(dx) || 1e-6), (h / 2 + 3) / (Math.abs(dy) || 1e-6)));
  const ex = b.x + dx * reach;
  const ey = b.y + dy * reach;
  return {
    d: `M${a.x},${a.y} Q${cx},${cy} ${ex},${ey}`,
    labelX: (a.x + 2 * cx + b.x) / 4,
    labelY: (a.y + 2 * cy + b.y) / 4,
  };
}

export function KnowledgeGraph({ graph }: { graph: Graph }) {
  const { search } = useDeepSearch();
  const nodes = useMemo(() => layoutGraph(graph), [graph]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const [selected, setSelected] = useState<string | null>(null);
  const active = selected ? byId.get(selected) : nodes[0];

  const connected = (id: string) =>
    !selected || id === selected || graph.edges.some((e) => (e.from === selected && e.to === id) || (e.to === selected && e.from === id));

  return (
    <section aria-label="Knowledge graph">
      <SectionHeading title="How the ideas connect" hint="Tap an idea to see its links." />
      <div className="overflow-hidden rounded-xl border">
        <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full min-w-[34rem] select-none"
          role="img"
          aria-label={`Concept map of ${nodes[0]?.label ?? "the source"}`}
        >
          <defs>
            <marker id="kg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="var(--muted-foreground)" />
            </marker>
          </defs>
          {graph.edges.map((e) => {
            const a = byId.get(e.from);
            const b = byId.get(e.to);
            if (!a || !b) return null;
            const route = routeEdge(a, b);
            const lit = !selected || e.from === selected || e.to === selected;
            return (
              <g key={`${e.from}-${e.to}`} className="transition-opacity" opacity={lit ? 1 : 0.15}>
                <path d={route.d} fill="none" stroke="var(--input)" strokeWidth={1.5} markerEnd="url(#kg-arrow)" />
                <text
                  x={route.labelX}
                  y={route.labelY - 4}
                  textAnchor="middle"
                  fontSize={11}
                  fill="var(--muted-foreground)"
                  paintOrder="stroke"
                  stroke="var(--card)"
                  strokeWidth={4}
                >
                  {e.label}
                </text>
              </g>
            );
          })}
          {nodes.map((n) => {
            const { w, h } = boxOf(n);
            const isSel = selected === n.id;
            return (
              <g
                key={n.id}
                transform={`translate(${n.x - w / 2}, ${n.y - h / 2})`}
                className="cursor-pointer transition-opacity"
                opacity={connected(n.id) ? 1 : 0.3}
                onClick={() => setSelected(isSel ? null : n.id)}
                role="button"
                tabIndex={0}
                aria-label={`${n.label}: ${n.detail}`}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" || ev.key === " ") {
                    ev.preventDefault();
                    setSelected(isSel ? null : n.id);
                  }
                }}
              >
                <rect
                  width={w}
                  height={h}
                  rx={12}
                  fill={isSel || (n.center && !selected) ? "var(--marker)" : "var(--background)"}
                  stroke="var(--foreground)"
                  strokeWidth={1.25}
                />
                {n.lines.map((line, i) => (
                  <text
                    key={i}
                    x={w / 2}
                    y={h / 2 + (i - (n.lines.length - 1) / 2) * 15 + 4.5}
                    textAnchor="middle"
                    fontSize={13}
                    fontWeight={n.center ? 600 : 500}
                    fill={isSel || (n.center && !selected) ? "var(--marker-ink)" : "var(--foreground)"}
                  >
                    {line}
                  </text>
                ))}
              </g>
            );
          })}
        </svg>
        </div>
        {active ? (
          <div className="flex flex-col gap-3 border-t p-4 sm:flex-row sm:items-center">
            <p className="flex-1 text-sm leading-relaxed">
              <span className="font-semibold">{active.label}: </span>
              <span className="text-muted-foreground">{active.detail}</span>
            </p>
            <Button variant="outline" size="sm" onClick={() => search(active.label)} className="shrink-0 self-start sm:self-auto">
              <Search /> Explore
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
