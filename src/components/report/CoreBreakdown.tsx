"use client";

import { ListTree, Play } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import type { Breakdown } from "@/lib/schemas/report";
import { ExploreChip } from "./ExploreChip";
import { usePlayer } from "./report-context";
import { SectionHeading } from "./SectionHeading";

export function CoreBreakdown({ breakdown }: { breakdown: Breakdown | undefined }) {
  const { seek, hasPlayer } = usePlayer();
  return (
    <section aria-label="Core breakdown">
      <SectionHeading icon={ListTree} eyebrow="Core breakdown" title="What it's actually saying" />
      {!breakdown ? (
        <div className="space-y-6" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-5 w-1/3" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-5/6" />
            </div>
          ))}
        </div>
      ) : (
        <ol className="relative space-y-8 border-l pl-6">
          {breakdown.sections.map((s, i) => (
            <li key={`${i}-${s.heading}`} className="relative">
              <span
                aria-hidden
                className="absolute top-1 -left-[31px] flex size-4 items-center justify-center rounded-full border-2 border-background bg-highlight text-[0px]"
              />
              <div className="mb-1.5 flex flex-wrap items-center gap-2">
                {s.timestamp ? (
                  <button
                    type="button"
                    onClick={() => seek(s.timestamp!.seconds)}
                    disabled={!hasPlayer}
                    className="inline-flex items-center gap-1 rounded-md bg-accent px-1.5 py-0.5 font-mono text-xs text-accent-foreground transition-opacity hover:opacity-80 disabled:cursor-default disabled:opacity-60"
                    aria-label={`Jump the video to ${s.timestamp.label}`}
                  >
                    <Play className="size-3 fill-current" aria-hidden />
                    {s.timestamp.label}
                  </button>
                ) : null}
                <h3 className="text-lg font-semibold leading-snug">{s.heading}</h3>
              </div>
              <p className="reading max-w-prose text-foreground/90">{s.summary}</p>
              {s.keyPoints.length > 0 ? (
                <ul className="mt-3 max-w-prose space-y-1.5">
                  {s.keyPoints.map((p) => (
                    <li key={p} className="flex gap-2 text-[0.95rem] leading-relaxed text-muted-foreground">
                      <span aria-hidden className="mt-2.5 size-1 shrink-0 rounded-full bg-muted-foreground/60" />
                      {p}
                    </li>
                  ))}
                </ul>
              ) : null}
              {s.exploreQueries.length > 0 ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {s.exploreQueries.map((q) => (
                    <ExploreChip key={q} query={q} />
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
