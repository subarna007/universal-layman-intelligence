import { Skeleton } from "@/components/ui/skeleton";
import type { JargonTerm, Tldr } from "@/lib/schemas/report";
import { JargonText } from "./JargonText";

/** Split off the first sentence, so the one line that matters can be marked. */
export function firstSentence(text: string): [string, string] {
  const m = /^.+?[.!?](?=\s|$)/s.exec(text);
  return m ? [m[0], text.slice(m[0].length)] : [text, ""];
}

export function TldrCard({ tldr, partialPitch, terms }: { tldr: Tldr | undefined; partialPitch: string | null; terms: readonly JargonTerm[] }) {
  if (!tldr) {
    return partialPitch ? (
      <p className="typing-caret font-display text-2xl leading-snug font-medium sm:text-[1.75rem]">{partialPitch}</p>
    ) : (
      <div className="space-y-3" aria-busy="true" aria-label="Writing the short version">
        <Skeleton className="h-7 w-full" />
        <Skeleton className="h-7 w-11/12" />
        <Skeleton className="h-7 w-2/3" />
      </div>
    );
  }
  const [lead, rest] = firstSentence(tldr.pitch);
  return (
    <section aria-label="The short version">
      <p className="font-display text-2xl leading-snug font-medium sm:text-[1.75rem]">
        <span className="marked marked-draw">{lead}</span>
        <JargonText text={rest} terms={terms} />
      </p>
      <p className="mt-5 max-w-prose leading-relaxed text-muted-foreground">
        <b className="font-semibold text-foreground">Why it matters.</b> {tldr.whyItMatters}
      </p>
    </section>
  );
}
