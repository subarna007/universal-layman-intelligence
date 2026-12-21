import { BookA, Lightbulb } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import type { Jargon } from "@/lib/schemas/report";
import { ExploreChip } from "./ExploreChip";
import { SectionHeading } from "./SectionHeading";

export function JargonDecoder({ jargon }: { jargon: Jargon | undefined }) {
  return (
    <section aria-label="Jargon decoder">
      <SectionHeading
        icon={BookA}
        eyebrow="Jargon decoder"
        title="The words, in plain English"
        aside={jargon ? <span className="text-sm text-muted-foreground">{jargon.terms.length} terms</span> : null}
      />
      {!jargon ? (
        <div className="grid gap-3 sm:grid-cols-2" aria-busy="true">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-36 rounded-xl" />
          ))}
        </div>
      ) : jargon.terms.length === 0 ? (
        <p className="text-sm text-muted-foreground">No jargon to decode — this one is already in plain English.</p>
      ) : (
        <dl className="grid gap-3 sm:grid-cols-2">
          {jargon.terms.map((t) => (
            <div key={t.term} className="flex flex-col rounded-xl border bg-card p-4 shadow-xs">
              <dt className="mb-1">
                <span className="font-semibold">{t.term}</span>
                {t.expansion ? <span className="ml-2 text-sm text-muted-foreground">{t.expansion}</span> : null}
              </dt>
              <dd className="flex flex-1 flex-col gap-2">
                <p className="text-[0.95rem] leading-relaxed">{t.plainMeaning}</p>
                <p className="flex gap-2 rounded-lg bg-muted/60 p-2.5 text-sm leading-relaxed text-muted-foreground">
                  <Lightbulb className="mt-0.5 size-4 shrink-0 text-highlight" aria-hidden />
                  <span>{t.analogy}</span>
                </p>
                <div className="mt-auto pt-1">
                  <ExploreChip query={t.searchQuery} label="Search deeper" />
                </div>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
