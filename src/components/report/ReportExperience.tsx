"use client";

import { useEffect, useRef } from "react";
import { useReportStream } from "@/hooks/use-report-stream";
import type { LaymanReport } from "@/lib/schemas/report";
import type { SourceMeta } from "@/lib/sse";
import { ReportView } from "./ReportView";

export const HISTORY_CHANGED_EVENT = "uli:history-changed";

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
    onDone: () => window.dispatchEvent(new Event(HISTORY_CHANGED_EVENT)),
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
      })
        .then(() => window.dispatchEvent(new Event(HISTORY_CHANGED_EVENT)))
        .catch(() => undefined);
    }
  }, [props, start, hydrate]);

  const url = state.meta?.normalizedUrl ?? props.url;
  return (
    <ReportView
      state={state}
      onRefresh={() => start(url, { forceRefresh: true })}
      onRetry={() => start(url, { forceRefresh: state.error?.code === "AI_INVALID_OUTPUT" })}
    />
  );
}
