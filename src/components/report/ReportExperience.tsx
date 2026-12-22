"use client";

import { useEffect, useRef, useState } from "react";
import { useReportStream } from "@/hooks/use-report-stream";
import { saveToLibrary } from "@/lib/library";
import { REPORT_SCHEMA_VERSION, type LaymanReport } from "@/lib/schemas/report";
import type { SourceMeta } from "@/lib/sse";
import { ReportView } from "./ReportView";

/** Fired by "New" / the logo: the home screen resets even if the URL was rewritten in place. */
export const NEW_REPORT_EVENT = "uli:new-report";

const MAX_AUTO_RETRIES = 2;
const AUTO_RETRY_DELAYS = [8, 20];

/** Errors that usually clear up on their own within seconds. */
export function isTransient(code: string, retryAfterSec: number | undefined): boolean {
  if (code === "AI_FAILED" && retryAfterSec !== undefined) return true; // overloaded / busy
  return code === "IN_PROGRESS" || code === "STREAM_STALLED" || code === "STREAM_INTERRUPTED" || code === "NETWORK_ERROR";
}

type Props =
  | { mode: "stream"; url: string; forceRefresh?: boolean }
  | { mode: "stored"; meta: SourceMeta; report: LaymanReport; url: string };

/**
 * Owns one report's lifecycle: live streaming or a stored report, plus
 * refresh/retry. Keeps the address bar on /r/<id> without a navigation so the
 * stream is never interrupted.
 */
export function ReportExperience(props: Props) {
  const { state, start, hydrate } = useReportStream({
    onMeta: (meta) => {
      const target = `/r/${meta.reportId}`;
      if (window.location.pathname !== target) window.history.replaceState(window.history.state, "", target);
    },
  });
  const started = useRef<string | null>(null);

  useEffect(() => {
    const key = props.mode === "stream" ? `s:${props.url}:${props.forceRefresh ? 1 : 0}` : `h:${props.meta.reportId}`;
    if (started.current === key) return;
    started.current = key;
    if (props.mode === "stream") {
      start(props.url, { forceRefresh: props.forceRefresh });
    } else {
      hydrate(props.meta, props.report);
      // Shared links add the report to this browser's history.
      void fetch("/api/history", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reportId: props.meta.reportId }),
      }).catch(() => undefined);
    }
  }, [props, start, hydrate]);

  const url = state.meta?.normalizedUrl ?? props.url;

  // Keep a copy in this browser: it outlives the server's cache.
  useEffect(() => {
    const { tldr, breakdown, jargon, graph, audio } = state.sections;
    if (state.phase !== "done" || !state.meta || !tldr || !breakdown || !jargon) return;
    saveToLibrary(state.meta, {
      schemaVersion: REPORT_SCHEMA_VERSION,
      tldr,
      breakdown,
      jargon,
      graph: graph ?? null,
      audio: audio ?? null,
    });
  }, [state.phase, state.meta, state.sections]);

  // Gemini overloads are usually brief: retry automatically, with growing waits.
  const autoRetries = useRef(0);
  const [retryIn, setRetryIn] = useState<number | null>(null);
  const shouldAutoRetry = state.phase === "error" && !!state.error && isTransient(state.error.code, state.error.retryAfterSec);
  const errorKey = state.phase === "error" ? `${state.error?.code}:${state.error?.message}` : null;

  useEffect(() => {
    if (state.phase === "done") autoRetries.current = 0;
  }, [state.phase]);

  useEffect(() => {
    if (!shouldAutoRetry || autoRetries.current >= MAX_AUTO_RETRIES) return;
    let remaining = AUTO_RETRY_DELAYS[autoRetries.current] ?? 20;
    setRetryIn(remaining);
    const id = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(id);
        setRetryIn(null);
        autoRetries.current += 1;
        start(url);
      } else {
        setRetryIn(remaining);
      }
    }, 1000);
    return () => {
      clearInterval(id);
      setRetryIn(null);
    };
    // Re-arm only when a new error arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errorKey]);

  return (
    <ReportView
      state={state}
      autoRetryIn={retryIn}
      onRefresh={() => {
        autoRetries.current = 0;
        start(url, { forceRefresh: true });
      }}
      onRetry={() => {
        autoRetries.current = 0;
        start(url, { forceRefresh: state.error?.code === "AI_INVALID_OUTPUT" });
      }}
    />
  );
}
