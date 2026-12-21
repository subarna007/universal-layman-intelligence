import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function SectionHeading({ icon: Icon, eyebrow, title, aside }: { icon: LucideIcon; eyebrow: string; title: string; aside?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="mb-1 flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
          <Icon className="size-3.5" aria-hidden />
          {eyebrow}
        </p>
        <h2 className="font-serif text-2xl tracking-tight sm:text-[1.7rem]">{title}</h2>
      </div>
      {aside}
    </div>
  );
}
