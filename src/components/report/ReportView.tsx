"use client";

import { AlertTriangle, Check, FileText, Globe, Link2, RefreshCw, SquarePlay } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { ReportStreamState } from "@/hooks/use-report-stream";
import { formatDuration, hostnameOf } from "@/lib/utils";
import { CoreBreakdown } from "./CoreBreakdown";
import { DeepSearchPanel } from "./DeepSearchPanel";
import { JargonDecoder } from "./JargonDecoder";
import { KnowledgeGraph } from "./KnowledgeGraph";
import { ListenPanel } from "./ListenPanel";
import { ReportProviders } from "./report-context";
import { TldrCard } from "./TldrCard";
import { YouTubePlayerSync } from "./YouTubePlayerSync";

const KIND_ICON = { youtube: SquarePlay, web: Globe, pdf: FileText } as const;

export function ReportView({
  state,
  onRefresh,
  onRetry,
  autoRetryIn = null,
}: {
  state: ReportStreamState;
  onRefresh: () => void;
  onRetry: () => void;
  autoRetryIn?: number | null;
}) {
  const { meta, sections, phase } = state;
  const streaming = phase === "streaming";
  const stopped = phase === "error";
  const subject = sections.tldr?.subject ?? null;

  return (
    <ReportProviders subject={subject}>
      <article className="mx-auto w-full max-w-6xl px-4 pb-24 sm:px-6">
        <ReportHeader state={state} onRefresh={onRefresh} />

        {state.error ? (
          <div role="alert" className="mb-8 flex flex-col gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 sm:flex-row sm:items-center">
            <AlertTriangle className="size-5 shrink-0 text-destructive" aria-hidden />
            <p className="flex-1 text-sm">
              {state.error.message}
              {autoRetryIn !== null ? (
                <span className="text-muted-foreground"> Retrying automatically in {autoRetryIn}s…</span>
              ) : state.error.retryAfterSec ? (
                <span className="text-muted-foreground"> Waiting about {state.error.retryAfterSec}s usually helps.</span>
              ) : null}
            </p>
            <Button variant="outline" size="sm" onClick={onRetry}>
              <RefreshCw /> {autoRetryIn !== null ? "Retry now" : "Try again"}
            </Button>
          </div>
        ) : null}

        {phase === "error" && !sections.tldr ? null : (
          <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-12">
            <div className="min-w-0 space-y-14">
              {meta?.sourceKind === "youtube" && meta.videoId ? (
                <div className="lg:hidden">
                  <YouTubePlayerSync videoId={meta.videoId} startSec={meta.startSec} title={meta.title} />
                </div>
              ) : null}
              {/* Once a run has stopped, never leave skeletons for sections that won't arrive. */}
              {!stopped || sections.tldr || state.partialPitch ? (
                <TldrCard tldr={sections.tldr} partialPitch={state.partialPitch} />
              ) : null}
              {!stopped || sections.audio ? <ListenPanel audio={sections.audio} pending={streaming} /> : null}
              {!stopped || sections.breakdown ? <CoreBreakdown breakdown={sections.breakdown} /> : null}
              {sections.graph || streaming ? <KnowledgeGraph graph={sections.graph} pending={streaming} /> : null}
              {!stopped || sections.jargon ? <JargonDecoder jargon={sections.jargon} /> : null}
            </div>
            <aside className="space-y-6 lg:sticky lg:top-20 lg:self-start">
              {meta?.sourceKind === "youtube" && meta.videoId ? (
                <div className="hidden lg:block">
                  <YouTubePlayerSync videoId={meta.videoId} startSec={meta.startSec} title={meta.title} />
                </div>
              ) : null}
              <DeepSearchPanel />
              {streaming && state.stageMessage ? <StageStatus message={state.stageMessage} /> : null}
            </aside>
          </div>
        )}
      </article>
    </ReportProviders>
  );
}

function ReportHeader({ state, onRefresh }: { state: ReportStreamState; onRefresh: () => void }) {
  const { meta, phase } = state;
  const [copied, setCopied] = useState(false);
  const Icon = meta ? KIND_ICON[meta.sourceKind] : Globe;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <header className="mb-8 flex flex-col gap-4 border-b pb-6 pt-8 sm:pt-10">
      {meta ? (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <Badge variant="outline">
              <Icon aria-hidden />
              {meta.sourceKind === "youtube" ? "Video" : meta.sourceKind === "pdf" ? "PDF" : "Article"}
            </Badge>
            <a href={meta.normalizedUrl} target="_blank" rel="noopener noreferrer" className="truncate hover:text-foreground hover:underline">
              {meta.author ? `${meta.author} · ` : ""}
              {hostnameOf(meta.normalizedUrl)}
            </a>
            {meta.durationSec ? <span>· {formatDuration(meta.durationSec)}</span> : null}
            {state.cached && phase === "done" ? <Badge variant="secondary">Instant · cached</Badge> : null}
            {meta.ingestMode === "fallback" ? (
              <Badge variant="destructive">Based on the video description only</Badge>
            ) : null}
          </div>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <h1 className="font-serif text-3xl leading-tight tracking-tight text-balance-safe sm:text-4xl">{meta.title}</h1>
            <div className="flex shrink-0 gap-2">
              <Button variant="outline" size="sm" onClick={copyLink} aria-label="Copy link to this report">
                {copied ? <Check /> : <Link2 />}
                {copied ? "Copied" : "Share"}
              </Button>
              <Button variant="outline" size="sm" onClick={onRefresh} disabled={phase === "streaming"} title="Regenerate this report with fresh AI analysis">
                <RefreshCw className={phase === "streaming" ? "animate-spin" : undefined} />
                Refresh
              </Button>
            </div>
          </div>
        </>
      ) : (
        <div className="space-y-3" aria-busy="true" aria-label="Loading source">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-10 w-3/4" />
          <p className="text-sm text-muted-foreground" aria-live="polite">{state.stageMessage ?? "Fetching the source…"}</p>
        </div>
      )}
    </header>
  );
}

/** Live stage line with an elapsed timer, so long video runs never look frozen. */
function StageStatus({ message }: { message: string }) {
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(startedAt);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const secs = Math.floor((now - startedAt) / 1000);
  return (
    <div className="space-y-1 text-sm text-muted-foreground">
      <p className="flex items-center gap-2" aria-live="polite">
        <span className="size-2 animate-pulse rounded-full bg-highlight" aria-hidden />
        {message}
        <span className="ml-auto font-mono text-xs tabular-nums">{secs}s</span>
      </p>
      {secs >= 45 ? (
        <p className="text-xs">Videos and long pages can take a couple of minutes. You can keep reading as sections arrive.</p>
      ) : null}
    </div>
  );
}
