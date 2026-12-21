"use client";

import { Network, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { Graph } from "@/lib/schemas/report";
import { cn } from "@/lib/utils";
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

export function KnowledgeGraph({ graph, pending }: { graph: Graph | undefined; pending: boolean }) {
  const { search } = useDeepSearch();
  const nodes = useMemo(() => (graph ? layoutGraph(graph) : []), [graph]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const [selected, setSelected] = useState<string | null>(null);
  const active = selected ? byId.get(selected) : nodes[0];

  if (!graph) {
    if (!pending) return null;
    return (
      <section aria-label="Knowledge graph">
        <SectionHeading icon={Network} eyebrow="Knowledge graph" title="How the ideas connect" />
        <Skeleton className="aspect-[720/440] w-full rounded-2xl" />
      </section>
    );
  }

  const connected = (id: string) =>
    !selected || id === selected || graph.edges.some((e) => (e.from === selected && e.to === id) || (e.to === selected && e.from === id));

  return (
    <section aria-label="Knowledge graph">
      <SectionHeading
        icon={Network}
        eyebrow="Knowledge graph"
        title="How the ideas connect"
        aside={<span className="text-sm text-muted-foreground">Tap a concept to focus it</span>}
      />
      <div className="overflow-hidden rounded-2xl border bg-card shadow-xs">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full select-none"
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
            // Stop the line short of the target box so the arrowhead stays visible.
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const len = Math.hypot(dx, dy) || 1;
            const pad = b.center ? 62 : 54;
            const ex = b.x - (dx / len) * pad;
            const ey = b.y - (dy / len) * (pad * 0.55);
            const lit = !selected || e.from === selected || e.to === selected;
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            return (
              <g key={`${e.from}-${e.to}`} className="transition-opacity" opacity={lit ? 1 : 0.15}>
                <line x1={a.x} y1={a.y} x2={ex} y2={ey} stroke="var(--border)" strokeWidth={1.5} markerEnd="url(#kg-arrow)" />
                <text
                  x={mx}
                  y={my - 4}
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
            const w = n.center ? 164 : 138;
            const h = n.lines.length > 1 ? 50 : 36;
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
                  fill={n.center ? "var(--primary)" : "var(--background)"}
                  stroke={isSel ? "var(--highlight)" : n.center ? "var(--primary)" : "var(--border)"}
                  strokeWidth={isSel ? 2.5 : 1.5}
                />
                {n.lines.map((line, i) => (
                  <text
                    key={i}
                    x={w / 2}
                    y={h / 2 + (i - (n.lines.length - 1) / 2) * 15 + 4.5}
                    textAnchor="middle"
                    fontSize={13}
                    fontWeight={n.center ? 600 : 500}
                    fill={n.center ? "var(--primary-foreground)" : "var(--foreground)"}
                  >
                    {line}
                  </text>
                ))}
              </g>
            );
          })}
        </svg>
        {active ? (
          <div className="flex flex-col gap-3 border-t p-4 sm:flex-row sm:items-center">
            <p className={cn("flex-1 text-sm leading-relaxed")}>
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
