"use client";

import { Search } from "lucide-react";
import { Popover } from "radix-ui";
import { Fragment, useMemo } from "react";
import type { JargonTerm } from "@/lib/schemas/report";
import { useDeepSearch } from "./report-context";

export interface JargonPiece {
  text: string;
  term?: JargonTerm;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Split text around the first mention of each term, longest terms first. */
export function splitJargon(text: string, terms: readonly JargonTerm[]): JargonPiece[] {
  const byName = new Map<string, JargonTerm>();
  for (const t of terms) {
    for (const name of [t.term, t.expansion]) if (name && name.length > 1) byName.set(name.toLowerCase(), t);
  }
  if (byName.size === 0) return [{ text }];
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).map(escape);
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(${names.join("|")})(?:s|es)?(?![\\p{L}\\p{N}])`, "giu");
  const seen = new Set<JargonTerm>();
  const out: JargonPiece[] = [];
  let at = 0;
  for (const m of text.matchAll(re)) {
    const term = byName.get(m[1]!.toLowerCase());
    if (!term || seen.has(term)) continue;
    seen.add(term);
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ text: m[0], term });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** Body text whose hard words open a plain-English note where they stand. */
export function JargonText({ text, terms }: { text: string; terms: readonly JargonTerm[] }) {
  const pieces = useMemo(() => splitJargon(text, terms), [text, terms]);
  return pieces.map((p, i) => (p.term ? <Term key={i} label={p.text} term={p.term} /> : <Fragment key={i}>{p.text}</Fragment>));
}

function Term({ label, term }: { label: string; term: JargonTerm }) {
  const { search } = useDeepSearch();
  return (
    <Popover.Root>
      <Popover.Trigger className="cursor-help rounded-sm font-[inherit] underline decoration-marker decoration-[0.22em] underline-offset-[0.18em] [text-decoration-skip-ink:none] hover:bg-marker hover:text-marker-ink data-[state=open]:bg-marker data-[state=open]:text-marker-ink">
        {label}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          sideOffset={8}
          collisionPadding={12}
          className="z-50 w-80 max-w-[calc(100vw-1.5rem)] rounded-xl border bg-popover p-4 text-[0.95rem] leading-relaxed text-popover-foreground shadow-xl data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          <p className="font-semibold">{term.term}</p>
          <p className="mt-1">{term.plainMeaning}</p>
          <p className="mt-2 text-muted-foreground">{term.analogy}</p>
          <Popover.Close
            onClick={() => search(term.searchQuery)}
            className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium underline underline-offset-4"
          >
            <Search className="size-3.5" aria-hidden /> Look deeper
          </Popover.Close>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
