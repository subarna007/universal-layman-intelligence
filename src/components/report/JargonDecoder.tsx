import type { Jargon } from "@/lib/schemas/report";
import { ExploreChip } from "./ExploreChip";
import { SectionHeading } from "./SectionHeading";

export function JargonDecoder({ jargon }: { jargon: Jargon }) {
  if (jargon.terms.length === 0) return null;
  return (
    <section aria-label="Hard words">
      <SectionHeading title="Hard words" hint="The same notes open when you tap an underlined word above." />
      <dl className="divide-y border-y">
        {jargon.terms.map((t) => (
          <div key={t.term} className="grid gap-x-6 gap-y-1.5 py-5 sm:grid-cols-[11rem_1fr]">
            <dt className="font-semibold">
              {t.term}
              {t.expansion && t.expansion.toLowerCase() !== t.term.toLowerCase() ? (
                <span className="block text-sm font-normal text-muted-foreground">{t.expansion}</span>
              ) : null}
            </dt>
            <dd className="max-w-prose leading-relaxed">
              {t.plainMeaning} <span className="text-muted-foreground">{t.analogy}</span>
              <div className="mt-2.5">
                <ExploreChip query={t.searchQuery} label="Look deeper" />
              </div>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
