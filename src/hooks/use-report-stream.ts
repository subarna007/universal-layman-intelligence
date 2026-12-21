"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";
import type { LaymanReport } from "@/lib/schemas/report";
import { SseParser, type SectionEvent, type SourceMeta, type StreamEvent } from "@/lib/sse";

type Sections = {
  [K in SectionEvent["key"]]?: Extract<SectionEvent, { key: K }>["data"];
};

export interface StreamError {
  code: string;
  message: string;
  retryable: boolean;
  retryAfterSec?: number;
}

export interface ReportStreamState {
  phase: "idle" | "streaming" | "done" | "error";
  meta: SourceMeta | null;
  stageMessage: string | null;
  partialPitch: string | null;
  sections: Sections;
  sectionErrors: Partial<Record<"timeline" | "blindSpots", string>>;
  error: StreamError | null;
  cached: boolean;
}

type Action =
  | { type: "start" }
  | { type: "event"; event: StreamEvent }
  | { type: "fail"; error: StreamError }
  | { type: "streamEnded" }
  | { type: "hydrate"; meta: SourceMeta; report: LaymanReport };

export const initialStreamState: ReportStreamState = {
  phase: "idle",
  meta: null,
  stageMessage: null,
  partialPitch: null,
  sections: {},
  sectionErrors: {},
  error: null,
  cached: false,
};

export function reportStreamReducer(state: ReportStreamState, action: Action): ReportStreamState {
  switch (action.type) {
    case "start":
      return { ...initialStreamState, phase: "streaming", meta: state.meta, stageMessage: "Starting…" };
    case "hydrate": {
      const r = action.report;
      return {
        ...initialStreamState,
        phase: "done",
        meta: action.meta,
        cached: true,
        sections: {
          tldr: r.tldr,
          breakdown: r.breakdown,
          jargon: r.jargon,
          ...(r.timeline ? { timeline: r.timeline } : {}),
          ...(r.blindSpots ? { blindSpots: r.blindSpots } : {}),
        },
        sectionErrors: {
          ...(r.timeline ? {} : { timeline: "Context research wasn't available for this report." }),
          ...(r.blindSpots ? {} : { blindSpots: "The blind-spot check wasn't available for this report." }),
        },
      };
    }
    case "fail":
      return { ...state, phase: "error", error: action.error, stageMessage: null };
    case "streamEnded":
      return state.phase === "streaming"
        ? {
            ...state,
            phase: "error",
            error: {
              code: "STREAM_INTERRUPTED",
              message: "The connection closed before the report finished. Please try again.",
              retryable: true,
            },
          }
        : state;
    case "event": {
      const e = action.event;
      switch (e.type) {
        case "meta":
          return { ...state, meta: e.data, cached: e.data.cached };
        case "status":
          return { ...state, stageMessage: e.data.message };
        case "partial":
          return { ...state, partialPitch: e.data.pitch };
        case "section":
          return { ...state, sections: { ...state.sections, [e.data.key]: e.data.data } };
        case "sectionError":
          return { ...state, sectionErrors: { ...state.sectionErrors, [e.data.key]: e.data.message } };
        case "error":
          return { ...state, phase: "error", error: e.data, stageMessage: null };
        case "done":
          return { ...state, phase: "done", stageMessage: null, cached: e.data.cached };
      }
    }
  }
}

/** Heartbeats arrive every 15 s; this much silence means the connection is dead. */
export const STREAM_IDLE_TIMEOUT_MS = 45_000;

export interface UseReportStream {
  state: ReportStreamState;
  start: (url: string, opts?: { forceRefresh?: boolean }) => void;
  hydrate: (meta: SourceMeta, report: LaymanReport) => void;
  cancel: () => void;
}

export function useReportStream(handlers: { onMeta?: (m: SourceMeta) => void; onDone?: () => void } = {}): UseReportStream {
  const [state, dispatch] = useReducer(reportStreamReducer, initialStreamState);
  const abortRef = useRef<AbortController | null>(null);
  const handlersRef = useRef(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  });

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  useEffect(() => cancel, [cancel]);

  const start = useCallback(
    (url: string, opts: { forceRefresh?: boolean } = {}) => {
      cancel();
      const controller = new AbortController();
      abortRef.current = controller;
      dispatch({ type: "start" });

      void (async () => {
        // Watchdog: any byte (including heartbeat comments) resets it.
        let stalled = false;
        let idleTimer: ReturnType<typeof setTimeout> | undefined;
        const resetIdle = () => {
          clearTimeout(idleTimer);
          idleTimer = setTimeout(() => {
            stalled = true;
            controller.abort();
          }, STREAM_IDLE_TIMEOUT_MS);
        };
        resetIdle();
        try {
          const res = await fetch("/api/analyze", {
            method: "POST",
            headers: { "content-type": "application/json", accept: "text/event-stream" },
            body: JSON.stringify({ url, forceRefresh: opts.forceRefresh ?? false }),
            signal: controller.signal,
          });
          if (!res.ok || !res.body) {
            const body = (await res.json().catch(() => null)) as { error?: StreamError } | null;
            dispatch({
              type: "fail",
              error: body?.error ?? {
                code: "HTTP_ERROR",
                message:
                  res.status === 504
                    ? "The server ran out of time. Please try again."
                    : `Request failed (${res.status}). Please try again.`,
                retryable: true,
              },
            });
            return;
          }
          const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
          const parser = new SseParser();
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            resetIdle();
            for (const event of parser.push(value)) {
              dispatch({ type: "event", event });
              if (event.type === "meta") handlersRef.current.onMeta?.(event.data);
              if (event.type === "done") handlersRef.current.onDone?.();
            }
          }
          dispatch({ type: "streamEnded" });
        } catch (e) {
          if (stalled) {
            dispatch({
              type: "fail",
              error: { code: "STREAM_STALLED", message: "The connection went quiet and was stopped. Please try again.", retryable: true },
            });
            return;
          }
          if (controller.signal.aborted) return; // cancelled by the user or a new request
          dispatch({
            type: "fail",
            error: {
              code: "NETWORK_ERROR",
              message: e instanceof Error && e.message ? `Network problem: ${e.message}` : "Network problem. Check your connection.",
              retryable: true,
            },
          });
        } finally {
          clearTimeout(idleTimer);
        }
      })();
    },
    [cancel],
  );

  const hydrate = useCallback((meta: SourceMeta, report: LaymanReport) => dispatch({ type: "hydrate", meta, report }), []);

  return { state, start, hydrate, cancel };
}
