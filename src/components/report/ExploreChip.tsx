"use client";

import { ArrowUpRight, Search } from "lucide-react";
import { googleSearchUrl } from "@/lib/search/google-links";
import { cn } from "@/lib/utils";
import { useDeepSearch } from "./report-context";

/** Opens the in-app deep-dive search; the arrow opens Google directly. */
export function ExploreChip({ query, label, className }: { query: string; label?: string; className?: string }) {
  const { search } = useDeepSearch();
  return (
    <span className={cn("inline-flex items-stretch overflow-hidden rounded-full border text-xs", className)}>
      <button
        type="button"
        onClick={() => search(query)}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:outline-none"
        aria-label={`Explore: ${query}`}
      >
        <Search className="size-3" aria-hidden />
        <span className="max-w-[16rem] truncate">{label ?? query}</span>
      </button>
      <a
        href={googleSearchUrl(query)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center border-l px-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
        aria-label={`Search Google for ${query} (opens in a new tab)`}
      >
        <ArrowUpRight className="size-3" aria-hidden />
      </a>
    </span>
  );
}
