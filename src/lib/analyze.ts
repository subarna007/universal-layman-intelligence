import "server-only";
import { nanoid } from "nanoid";
import type { Repositories, StoredReport } from "@/db/repository";
import { isServableCacheHit } from "@/db/repository";
import { runReportPipeline } from "@/lib/ai/pipeline";
import type { AIProvider, UnderstandInput } from "@/lib/ai/provider";
import { getEnv } from "@/lib/env";
import { AppError, toAppError } from "@/lib/errors";
import { normalizeUrl } from "@/lib/ingest/normalize";
import type { IngestedDocument } from "@/lib/ingest/readers";
import { fetchYouTubeMeta, type YouTubeMeta } from "@/lib/ingest/youtube-meta";
import { fetchTranscript, formatTranscript } from "@/lib/ingest/youtube-transcript";
import { REPORT_SCHEMA_VERSION } from "@/lib/schemas/report";
import type { SourceMeta, StreamEvent } from "@/lib/sse";

export interface AnalyzeDeps {
  repos: Repositories;
  ai: AIProvider;
  /** Called only when fresh generation (paid AI work) is about to start. */
  beforeGenerate: () => Promise<void>;
  fetchYouTubeMeta?: typeof fetchYouTubeMeta;
  fetchTranscript?: typeof fetchTranscript;
  readDocument?: (url: URL, signal: AbortSignal) => Promise<IngestedDocument>;
  now?: () => number;
}

export interface AnalyzeArgs {
  rawUrl: string;
  forceRefresh: boolean;
  anonId: string;
  emit: (e: StreamEvent) => void;
  signal: AbortSignal;
}

function metaFromRow(row: StoredReport, videoId: string | null, startSec: number | null, cached: boolean): SourceMeta {
  return {
    reportId: row.id,
    sourceKind: row.sourceKind,
    normalizedUrl: row.normalizedUrl,
    title: row.title,
    author: row.author,
    thumbnailUrl: row.thumbnailUrl,
    durationSec: row.durationSec,
    videoId,
    startSec,
    cached,
    ingestMode: row.ingestMode,
  };
}

/** True for titles that are file hashes or slugs rather than human titles. */
export function isMachineTitle(title: string): boolean {
  const t = title.trim();
  if (!t) return true;
  if (/^[0-9a-f]{12,}/i.test(t)) return true; // starts with a hash
  if (/^(paper|document|pdf document|download|file|index)$/i.test(t)) return true;
  return !/\s/.test(t) && t.length > 24; // one long token, e.g. a slug
}

/** Replay a stored report as stream events so the UI has one code path. */
export function replayCached(row: StoredReport, emit: (e: StreamEvent) => void, startSec: number | null): void {
  const report = row.report!;
  const videoId = row.sourceKind === "youtube" ? new URL(row.normalizedUrl).searchParams.get("v") : null;
  emit({ type: "meta", data: metaFromRow(row, videoId, startSec, true) });
  emit({ type: "section", data: { key: "tldr", data: report.tldr } });
  emit({ type: "section", data: { key: "breakdown", data: report.breakdown } });
  if (report.audio) emit({ type: "section", data: { key: "audio", data: report.audio } });
  if (report.graph) emit({ type: "section", data: { key: "graph", data: report.graph } });
  emit({ type: "section", data: { key: "jargon", data: report.jargon } });
  emit({ type: "done", data: { reportId: row.id, cached: true, tokensIn: row.tokensIn, tokensOut: row.tokensOut } });
}

export async function runAnalysis(args: AnalyzeArgs, deps: AnalyzeDeps): Promise<void> {
  const { emit, signal } = args;
  const now = deps.now ?? Date.now;
  const env = getEnv();
  const normalized = normalizeUrl(args.rawUrl);

  const existing = await deps.repos.reports.getByHash(normalized.hash);
  if (!args.forceRefresh && isServableCacheHit(existing, REPORT_SCHEMA_VERSION)) {
    replayCached(existing, emit, normalized.startSec);
    await deps.repos.reports.recordView(args.anonId, existing.id, now());
    return;
  }

  await deps.beforeGenerate();
  emit({ type: "status", data: { stage: "ingesting", message: "Fetching the source…" } });

  let ytMeta: YouTubeMeta | null = null;
  let transcript: string | null = null;
  let doc: IngestedDocument | null = null;
  if (normalized.kind === "youtube") {
    emit({ type: "status", data: { stage: "ingesting", message: "Fetching the video and its captions…" } });
    // Captions and metadata in parallel: the fast path costs no extra time.
    const [meta, captions] = await Promise.all([
      (deps.fetchYouTubeMeta ?? fetchYouTubeMeta)(normalized.videoId!, { apiKey: env.YOUTUBE_API_KEY, signal }),
      (deps.fetchTranscript ?? fetchTranscript)(normalized.videoId!, {
        apiKey: env.SUPADATA_API_KEY ?? env.TRANSCRIPT_API_KEY,
        signal,
      }).catch(() => null),
    ]);
    ytMeta = meta;
    transcript = captions ? formatTranscript(captions) : null;
    emit({
      type: "status",
      data: {
        stage: "ingesting",
        message: transcript
          ? "Captions found — writing your report…"
          : "No captions available — Gemini will watch the video (this takes longer)…",
      },
    });
  } else {
    // Web readers (and the HTML parser behind them) load only for web links,
    // so YouTube requests never pull in HTML-parsing code.
    const { getReader } = await import("@/lib/ingest/readers");
    const read = deps.readDocument ?? ((u: URL, s: AbortSignal) => getReader().read(u, s));
    doc = await read(normalized.url, signal);
    // A hosted reader cannot hand us raw PDF bytes; re-read PDFs locally.
    if (doc.kind === "web" && normalized.url.pathname.toLowerCase().endsWith(".pdf") && env.READER_PROVIDER !== "local") {
      doc = await getReader({ forPdf: true }).read(normalized.url, signal).catch(() => doc!);
    }
  }

  const sourceKind = ytMeta ? "youtube" : doc!.kind;
  let title = ytMeta ? ytMeta.title : doc!.title;
  const author = ytMeta ? ytMeta.author : doc!.kind === "web" ? (doc!.author ?? doc!.siteName) : null;
  const thumbnailUrl = ytMeta ? ytMeta.thumbnailUrl : doc!.kind === "web" ? doc!.leadImage : null;
  const durationSec = ytMeta?.durationSec ?? null;

  const claim = await deps.repos.reports.claim({
    newId: nanoid(12),
    urlHash: normalized.hash,
    normalizedUrl: normalized.normalizedUrl,
    originalUrl: args.rawUrl,
    sourceKind,
    title,
    modelId: ytMeta ? env.GEMINI_VIDEO_MODEL : env.GEMINI_TEXT_MODEL,
    schemaVersion: REPORT_SCHEMA_VERSION,
    now: now(),
  });
  if (claim.outcome === "busy") {
    throw new AppError("IN_PROGRESS", "This link is already being analyzed. It'll be ready in a moment — try again shortly.", {
      retryAfterSec: claim.retryAfterSec,
    });
  }
  const reportId = claim.id;

  emit({
    type: "meta",
    data: {
      reportId,
      sourceKind,
      normalizedUrl: normalized.normalizedUrl,
      title,
      author,
      thumbnailUrl,
      durationSec,
      videoId: normalized.videoId,
      startSec: normalized.startSec,
      cached: false,
      ingestMode: null,
    },
  });

  // Keep the claim fresh so a slow-but-alive run is never mistaken for a crash.
  const keepAlive = setInterval(() => {
    void deps.repos.reports.touch(reportId, now()).catch(() => undefined);
  }, 30_000);

  try {
    const input: UnderstandInput = ytMeta
      ? { kind: "youtube", watchUrl: `https://www.youtube.com/watch?v=${normalized.videoId}`, meta: ytMeta, transcript }
      : { kind: "document", doc: doc! };
    const result = await runReportPipeline({
      ai: deps.ai,
      input,
      title,
      url: normalized.normalizedUrl,
      durationSec,
      emit,
      signal,
    });
    // PDFs and some pages have machine-made names ("3f5ee24…-Paper"): use the topic instead.
    if (isMachineTitle(title)) title = result.report.tldr.subject;
    await deps.repos.reports.complete({
      id: reportId,
      report: result.report,
      sourceKind,
      title,
      author,
      thumbnailUrl,
      durationSec,
      ingestMode: result.ingestMode,
      modelId: result.modelId,
      tokensIn: result.usage.tokensIn,
      tokensOut: result.usage.tokensOut,
      now: now(),
    });
    await deps.repos.reports.recordView(args.anonId, reportId, now());
    emit({
      type: "done",
      data: { reportId, cached: false, tokensIn: result.usage.tokensIn, tokensOut: result.usage.tokensOut },
    });
  } catch (e) {
    const err = toAppError(e);
    await deps.repos.reports.fail(reportId, err.code, now()).catch(() => undefined);
    throw err;
  } finally {
    clearInterval(keepAlive);
  }
}
