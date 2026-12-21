import { Coffee } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import type { Tldr } from "@/lib/schemas/report";
import { ExploreChip } from "./ExploreChip";

export function TldrCard({ tldr, partialPitch }: { tldr: Tldr | undefined; partialPitch: string | null }) {
  const pitch = tldr?.pitch ?? partialPitch;
  return (
    <section aria-labelledby="tldr-heading" className="rounded-2xl border bg-card p-6 shadow-xs sm:p-8">
      <p id="tldr-heading" className="mb-3 flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        <Coffee className="size-3.5" aria-hidden />
        The 30-second version
        {tldr ? <span className="ml-auto normal-case tracking-normal">{Math.max(1, Math.round(tldr.readingTimeSec / 60))} min full read</span> : null}
      </p>
      {pitch ? (
        <p className={`font-serif text-xl leading-relaxed text-balance-safe sm:text-2xl ${tldr ? "" : "typing-caret"}`}>{pitch}</p>
      ) : (
        <div className="space-y-3" aria-busy="true" aria-label="Writing the summary">
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-6 w-11/12" />
          <Skeleton className="h-6 w-3/4" />
        </div>
      )}
      {tldr ? (
        <div className="mt-6 flex flex-col gap-4 border-t pt-5 sm:flex-row sm:items-start sm:justify-between">
          <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
            <span className="font-medium text-foreground">Why it matters: </span>
            {tldr.whyItMatters}
          </p>
          <ExploreChip query={tldr.subject} label="Explore this topic" className="shrink-0 self-start" />
        </div>
      ) : null}
    </section>
  );
}
