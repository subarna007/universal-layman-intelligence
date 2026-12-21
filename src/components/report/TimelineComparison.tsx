import { AlertCircle, History, Rocket, Sparkles, Clock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import type { Era, Timeline } from "@/lib/schemas/report";
import { cn } from "@/lib/utils";
import { SectionHeading } from "./SectionHeading";
import { SourceCards } from "./SourceCards";

const ERA_STYLE = {
  past: { label: "Then", sub: "How it used to work", icon: History, ring: "border-t-past", badge: "past" as const },
  present: { label: "Now", sub: "Where it stands today", icon: Sparkles, ring: "border-t-present", badge: "present" as const },
  future: { label: "Next", sub: "Where it's heading", icon: Rocket, ring: "border-t-future", badge: "future" as const },
};

const CONFIDENCE_LABEL = {
  speculative: "Speculative",
  likely: "Likely",
  "well-established": "Well established",
} as const;

function EraColumn({ era, kind, confidence }: { era: Era; kind: keyof typeof ERA_STYLE; confidence?: keyof typeof CONFIDENCE_LABEL }) {
  const style = ERA_STYLE[kind];
  const Icon = style.icon;
  return (
    <article className={cn("flex flex-col rounded-xl border border-t-4 bg-card p-5 shadow-xs", style.ring)}>
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <Badge variant={style.badge}>
          <Icon aria-hidden />
          {style.label}
        </Badge>
        <span className="text-xs text-muted-foreground">{era.timeframe}</span>
        {confidence ? (
          <Badge variant="outline" className="ml-auto">
            {CONFIDENCE_LABEL[confidence]}
          </Badge>
        ) : null}
      </header>
      <p className="mb-1 text-xs text-muted-foreground">{style.sub}</p>
      <h3 className="mb-2 font-semibold leading-snug">{era.headline}</h3>
      <p className="text-[0.95rem] leading-relaxed text-foreground/85">{era.narrative}</p>
      {era.keyFacts.length > 0 ? (
        <ul className="mt-4 space-y-1.5 border-t pt-3">
          {era.keyFacts.map((f) => (
            <li key={f} className="flex gap-2 text-sm text-muted-foreground">
              <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-current" />
              {f}
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

export function TimelineComparison({ timeline, error }: { timeline: Timeline | undefined; error: string | undefined }) {
  return (
    <section aria-label="Past, present and future">
      <SectionHeading icon={Clock} eyebrow="Context matrix" title="Past → Present → Future" aside={timeline ? <span className="text-sm text-muted-foreground">{timeline.topic}</span> : null} />
      {timeline ? (
        <div className="space-y-6">
          <div className="grid gap-4 lg:grid-cols-3">
            <EraColumn era={timeline.past} kind="past" />
            <EraColumn era={timeline.present} kind="present" />
            <EraColumn era={timeline.future} kind="future" confidence={timeline.future.confidence} />
          </div>
          <SourceCards sources={timeline.sources} label="Researched with live web sources" />
        </div>
      ) : error ? (
        <p className="flex items-start gap-2 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {error} You can still explore the topic with the search panel, or use <strong>Refresh</strong> to try again.
          </span>
        </p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3" aria-busy="true" aria-label="Researching history and future">
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-3 rounded-xl border p-5">
              <Skeleton className="h-5 w-16 rounded-full" />
              <Skeleton className="h-5 w-3/4" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
