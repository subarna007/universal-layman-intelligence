import { ExternalLink } from "lucide-react";
import type { SourceRef } from "@/lib/schemas/report";

export function SourceCards({ sources, label = "Sources" }: { sources: (SourceRef & { snippet?: string | null })[]; label?: string }) {
  if (sources.length === 0) return null;
  return (
    <div>
      <p className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {sources.map((s) => (
          <li key={s.url}>
            <a
              href={s.url}
              target="_blank"
              rel="noopener noreferrer"
              className="group flex h-full flex-col gap-1 rounded-lg border bg-card p-3 transition-colors hover:border-highlight/40 hover:bg-accent/40"
            >
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(s.domain)}&sz=32`}
                  alt=""
                  width={14}
                  height={14}
                  loading="lazy"
                  className="rounded-sm"
                />
                <span className="truncate">{s.domain}</span>
                <ExternalLink className="ml-auto size-3 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
              </span>
              <span className="line-clamp-2 text-sm font-medium leading-snug">{s.title}</span>
              {s.snippet ? <span className="line-clamp-2 text-xs text-muted-foreground">{s.snippet}</span> : null}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
