"use client";

import { Play } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import type { Breakdown, JargonTerm } from "@/lib/schemas/report";
import { ExploreChip } from "./ExploreChip";
import { JargonText } from "./JargonText";
import { usePlayer } from "./report-context";
import { SectionHeading } from "./SectionHeading";

export function CoreBreakdown({ breakdown, terms }: { breakdown: Breakdown | undefined; terms: readonly JargonTerm[] }) {
  const { seek, hasPlayer } = usePlayer();
  const timed = breakdown?.sections.some((s) => s.timestamp) ?? false;
  return (
    <section aria-label="Part by part">
      <SectionHeading title="Part by part" hint={timed ? "Tap a time to jump the video there." : undefined} />
      {!breakdown ? (
        <div className="space-y-8" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-2.5">
              <Skeleton className="h-6 w-1/2" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-5/6" />
            </div>
          ))}
        </div>
      ) : (
        <ol className="divide-y border-y">
          {breakdown.sections.map((s, i) => (
            <li key={`${i}-${s.heading}`} className="grid gap-x-5 gap-y-2 py-7 sm:grid-cols-[4.75rem_1fr]">
              <div className="pt-0.5">
                {s.timestamp ? (
                  <button
                    type="button"
                    onClick={() => seek(s.timestamp!.seconds)}
                    disabled={!hasPlayer}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md bg-secondary px-2 font-mono text-xs tabular-nums hover:bg-marker hover:text-marker-ink disabled:opacity-60"
                    aria-label={`Play the video from ${s.timestamp.label}`}
                  >
                    <Play className="size-3 fill-current" aria-hidden />
                    {s.timestamp.label}
                  </button>
                ) : null}
              </div>
              <div className="min-w-0">
                <h3 className="font-display text-xl leading-snug font-semibold">{s.heading}</h3>
                <p className="reading mt-2 max-w-prose">
                  <JargonText text={s.summary} terms={terms} />
                </p>
                {s.keyPoints.length > 0 ? (
                  <ul className="mt-3 max-w-prose list-disc space-y-1 pl-5 leading-relaxed text-muted-foreground marker:text-input">
                    {s.keyPoints.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                ) : null}
                {s.exploreQueries[0] ? (
                  <div className="mt-4">
                    <ExploreChip query={s.exploreQueries[0]} />
                  </div>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
