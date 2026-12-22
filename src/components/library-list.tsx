"use client";

import { FileText, Globe, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { useLibrary } from "@/hooks/use-library";
import { removeFromLibrary } from "@/lib/library";
import { hostnameOf, relativeTime } from "@/lib/utils";

/** Reports saved in this browser, newest first. Renders nothing when empty. */
export function LibraryList() {
  const entries = useLibrary();
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle
      ? entries.filter((e) => `${e.meta.title} ${e.meta.author ?? ""} ${e.report.tldr.subject}`.toLowerCase().includes(needle))
      : entries;
  }, [entries, q]);
  if (entries.length === 0) return null;

  return (
    <section aria-labelledby="library-heading">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 id="library-heading" className="font-display text-2xl font-semibold tracking-tight">
          Your library
        </h2>
        {entries.length > 5 ? (
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search your library" className="w-full sm:w-56" />
        ) : null}
      </div>
      {shown.length === 0 ? <p className="text-muted-foreground">Nothing matches “{q}”.</p> : null}
      <ul className="grid gap-x-6 gap-y-5 sm:gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map(({ meta, savedAt }) => (
          <li key={meta.reportId} className="group relative">
            <Link href={`/r/${meta.reportId}`} className="flex items-start gap-4 sm:block">
              <span className="relative flex aspect-video w-32 shrink-0 items-center justify-center sm:w-full overflow-hidden rounded-lg bg-muted">
                {meta.thumbnailUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={meta.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" />
                ) : meta.sourceKind === "pdf" ? (
                  <FileText className="size-7 text-muted-foreground" aria-hidden />
                ) : (
                  <Globe className="size-7 text-muted-foreground" aria-hidden />
                )}
              </span>
              <span className="min-w-0 flex-1 pr-9 sm:pr-0">
              <span className="line-clamp-2 sm:mt-3 font-medium leading-snug group-hover:underline">{meta.title}</span>
              <span className="mt-1 block truncate text-sm text-muted-foreground">
                {meta.author ?? hostnameOf(meta.normalizedUrl)}, {relativeTime(savedAt)}
              </span>
              </span>
            </Link>
            <button
              type="button"
              onClick={() => removeFromLibrary(meta.reportId)}
              aria-label={`Remove ${meta.title}`}
              className="absolute top-0 right-0 sm:top-2 sm:right-2 flex size-8 items-center justify-center rounded-full bg-background/90 opacity-0 shadow-sm group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
            >
              <X className="size-4" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
