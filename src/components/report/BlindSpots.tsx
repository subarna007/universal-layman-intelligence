import { AlertCircle, EyeOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import type { BlindSpots as BlindSpotsData } from "@/lib/schemas/report";
import { cn } from "@/lib/utils";
import { SectionHeading } from "./SectionHeading";
import { SourceCards } from "./SourceCards";

const KIND_LABEL: Record<BlindSpotsData["items"][number]["kind"], string> = {
  omission: "Left out",
  oversimplification: "Oversimplified",
  counterpoint: "Counterpoint",
  bias: "Possible bias",
  outdated: "Outdated",
};

const SEVERITY_DOT = { minor: "bg-muted-foreground/50", notable: "bg-amber-500", major: "bg-destructive" } as const;

export function BlindSpots({ data, error }: { data: BlindSpotsData | undefined; error: string | undefined }) {
  return (
    <section aria-label="Blind spots and counterpoints">
      <SectionHeading icon={EyeOff} eyebrow="Blind spots" title="What it skipped or got wrong" />
      {data ? (
        <div className="space-y-6">
          {data.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">No significant blind spots found — the source holds up well.</p>
          ) : (
            <ul className="space-y-3">
              {data.items.map((item) => (
                <li key={item.point} className="flex gap-3 rounded-xl border bg-card p-4 shadow-xs">
                  <span aria-hidden className={cn("mt-2 size-2 shrink-0 rounded-full", SEVERITY_DOT[item.severity])} />
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="secondary">{KIND_LABEL[item.kind]}</Badge>
                      <span className="text-xs text-muted-foreground capitalize">{item.severity}</span>
                    </div>
                    <p className="leading-relaxed">{item.point}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <SourceCards sources={data.sources} label="Checked against" />
        </div>
      ) : error ? (
        <p className="flex items-start gap-2 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : (
        <div className="space-y-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20 rounded-xl" />
          ))}
        </div>
      )}
    </section>
  );
}
