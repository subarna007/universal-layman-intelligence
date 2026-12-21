"use client";

import { FileText, Globe, History, Search, SquarePlay } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { HistoryItem, HistoryResponse } from "@/lib/schemas/api";
import { cn, hostnameOf, relativeTime } from "@/lib/utils";
import { HISTORY_CHANGED_EVENT } from "./report/ReportExperience";

const KINDS = [
  { id: undefined, label: "All" },
  { id: "youtube", label: "Videos" },
  { id: "web", label: "Articles" },
  { id: "pdf", label: "PDFs" },
] as const;

const KIND_ICON = { youtube: SquarePlay, web: Globe, pdf: FileText } as const;

export function HistorySidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<(typeof KINDS)[number]["id"]>(undefined);
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(
    async (cursor?: number) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const params = new URLSearchParams({ limit: "30" });
      if (q.trim()) params.set("q", q.trim());
      if (kind) params.set("kind", kind);
      if (cursor) params.set("cursor", String(cursor));
      try {
        const res = await fetch(`/api/history?${params}`, { signal: controller.signal, cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as HistoryResponse;
        setItems((prev) => (cursor && prev ? [...prev, ...data.items] : data.items));
        setNextCursor(data.nextCursor);
        setError(false);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    },
    [q, kind],
  );

  useEffect(() => {
    const t = setTimeout(() => void load(), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  useEffect(() => {
    const refresh = () => void load();
    window.addEventListener(HISTORY_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(HISTORY_CHANGED_EVENT, refresh);
  }, [load]);

  return (
    <nav aria-label="Your history" className="flex h-full min-h-0 flex-col">
      <div className="space-y-3 p-4 pb-3">
        <p className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
          <History className="size-3.5" aria-hidden />
          Your history
        </p>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search history" className="h-8 pl-8 text-sm" aria-label="Search history" />
        </div>
        <div className="flex gap-1" role="group" aria-label="Filter by type">
          {KINDS.map((k) => (
            <button
              key={k.label}
              type="button"
              onClick={() => setKind(k.id)}
              aria-pressed={kind === k.id}
              className={cn(
                "rounded-full px-2.5 py-1 text-xs transition-colors",
                kind === k.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent",
              )}
            >
              {k.label}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {items === null && !error ? (
          <div className="space-y-2 px-2">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : error ? (
          <p className="px-2 text-sm text-muted-foreground">Couldn&apos;t load history.</p>
        ) : items && items.length === 0 ? (
          <p className="px-2 text-sm text-muted-foreground">{q || kind ? "No matches." : "Links you analyze will appear here."}</p>
        ) : (
          <ul className="space-y-0.5">
            {items?.map((item) => {
              const Icon = KIND_ICON[item.sourceKind];
              const active = pathname === `/r/${item.reportId}`;
              return (
                <li key={item.reportId}>
                  <Link
                    href={`/r/${item.reportId}`}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex gap-2.5 rounded-lg px-2 py-2 transition-colors",
                      active ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
                    )}
                  >
                    <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0">
                      <span className="line-clamp-2 text-sm leading-snug">{item.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {item.author ?? hostnameOf(item.normalizedUrl)} · {relativeTime(item.viewedAt)}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {nextCursor ? (
          <button type="button" onClick={() => void load(nextCursor)} className="mt-2 w-full rounded-lg py-2 text-xs text-muted-foreground hover:bg-accent">
            Load more
          </button>
        ) : null}
      </div>
    </nav>
  );
}
