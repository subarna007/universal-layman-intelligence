"use client";

import { ArrowUpRight, Loader2, Search, Sparkles } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { DeepSearchResult } from "@/lib/schemas/search";
import { useDeepSearch } from "./report-context";
import { SourceCards } from "./SourceCards";

type PanelState =
  | { status: "idle" }
  | { status: "loading"; query: string }
  | { status: "done"; result: DeepSearchResult }
  | { status: "error"; query: string; message: string };

export function DeepSearchPanel() {
  const { request, subject } = useDeepSearch();
  const [input, setInput] = useState("");
  const [state, setState] = useState<PanelState>({ status: "idle" });
  const abortRef = useRef<AbortController | null>(null);

  const run = useCallback(
    async (query: string) => {
      const q = query.trim();
      if (q.length < 2) return;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setState({ status: "loading", query: q });
      try {
        const res = await fetch("/api/search", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ query: q, ...(subject ? { context: subject } : {}) }),
          signal: controller.signal,
        });
        const body = (await res.json()) as DeepSearchResult | { error: { message: string } };
        if (!res.ok || "error" in body) {
          setState({ status: "error", query: q, message: "error" in body ? body.error.message : `Search failed (${res.status}).` });
          return;
        }
        setState({ status: "done", result: body });
      } catch {
        if (!controller.signal.aborted) setState({ status: "error", query: q, message: "Network problem. Try again." });
      }
    },
    [subject],
  );

  useEffect(() => {
    if (!request) return;
    // Sync the box with an external "Explore" click, then run the search.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setInput(request.query);
    void run(request.query);
  }, [request, run]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void run(input);
  };

  return (
    <section id="deep-search" aria-label="Deep-dive search" className="scroll-mt-20 rounded-2xl border bg-card p-4 shadow-xs sm:p-5">
      <p className="mb-3 flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        <Search className="size-3.5" aria-hidden />
        Deep-dive search
      </p>
      <form onSubmit={onSubmit} className="flex gap-2" role="search">
        <label htmlFor="deep-search-input" className="sr-only">
          Search any concept
        </label>
        <Input
          id="deep-search-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={subject ? `Ask anything about ${subject}…` : "Search any concept…"}
          maxLength={200}
          autoComplete="off"
        />
        <Button type="submit" size="icon" aria-label="Search" disabled={state.status === "loading" || input.trim().length < 2}>
          {state.status === "loading" ? <Loader2 className="animate-spin" /> : <Search />}
        </Button>
      </form>

      <div className="mt-4 space-y-4" aria-live="polite">
        {state.status === "idle" ? (
          <p className="text-sm text-muted-foreground">Click any “Explore” chip in the report, or type a question.</p>
        ) : null}
        {state.status === "loading" ? (
          <div className="space-y-2" aria-busy="true">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="mt-3 h-16 w-full rounded-lg" />
          </div>
        ) : null}
        {state.status === "error" ? (
          <div className="space-y-2 text-sm">
            <p className="text-destructive">{state.message}</p>
            <a
              className="inline-flex items-center gap-1 text-highlight hover:underline"
              href={`https://www.google.com/search?q=${encodeURIComponent(state.query)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Search Google instead <ArrowUpRight className="size-3.5" aria-hidden />
            </a>
          </div>
        ) : null}
        {state.status === "done" ? <SearchResult result={state.result} /> : null}
      </div>
    </section>
  );
}

function SearchResult({ result }: { result: DeepSearchResult }) {
  return (
    <div className="space-y-4">
      {result.answer ? (
        <div className="rounded-lg bg-muted/60 p-3">
          <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Sparkles className="size-3.5 text-highlight" aria-hidden />
            Quick answer
          </p>
          <p className="text-sm leading-relaxed whitespace-pre-line">{result.answer}</p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {result.provider === "links"
            ? "An AI answer isn't available right now, so here are direct links to explore."
            : "No direct answer found — try the sources below."}
        </p>
      )}
      <SourceCards sources={result.sources} label="Sources" />
      <div>
        <p className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Keep exploring</p>
        <div className="flex flex-wrap gap-2">
          {result.relatedLinks.map((l) => (
            <a
              key={l.label}
              href={l.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              {l.label}
              <ArrowUpRight className="size-3" aria-hidden />
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}
