import type { IngestMode } from "@/db/repository";
import { toAppError } from "@/lib/errors";
import {
  BlindSpotsSchema,
  BreakdownSchema,
  estimateReadingTimeSec,
  JargonSchema,
  REPORT_SCHEMA_VERSION,
  TimelineSchema,
  TldrSchema,
  toTimestamp,
  type BlindSpots,
  type Breakdown,
  type Jargon,
  type LaymanReport,
  type Timeline,
  type Tldr,
} from "@/lib/schemas/report";
import type { StreamEvent } from "@/lib/sse";
import { addUsage, type Usage } from "./gemini/client";
import type { SourceContext, StageAOutput, TimelineOutput } from "./prompts";
import type { AIProvider, GroundedResult, UnderstandInput } from "./provider";

export interface PipelineArgs {
  ai: AIProvider;
  input: UnderstandInput;
  /** Already-fetched page/video title: passed to Stage B to keep it grounded. */
  title: string;
  url: string;
  durationSec: number | null;
  emit: (event: StreamEvent) => void;
  signal: AbortSignal;
}

export interface PipelineResult {
  report: LaymanReport;
  ingestMode: IngestMode;
  modelId: string;
  usage: Usage;
}

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };
const settle = <T>(p: Promise<T>): Promise<Settled<T>> =>
  p.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );

export function mapStageA(
  out: StageAOutput,
  opts: { withTimestamps: boolean; durationSec: number | null },
): { tldr: Tldr; breakdown: Breakdown; jargon: Jargon } {
  const tldr = TldrSchema.parse({
    subject: out.subject,
    pitch: out.pitch,
    whyItMatters: out.whyItMatters,
    readingTimeSec: estimateReadingTimeSec(
      out.pitch,
      out.whyItMatters,
      ...out.sections.flatMap((s) => [s.summary, ...s.keyPoints]),
      ...out.terms.map((t) => `${t.plainMeaning} ${t.analogy}`),
    ),
  });

  let sections = out.sections.map((s) => ({
    heading: s.heading,
    summary: s.summary,
    keyPoints: s.keyPoints,
    timestamp: opts.withTimestamps ? toTimestamp(s.timestampSec, opts.durationSec) : null,
    exploreQueries: s.exploreQueries,
  }));
  // Keep source order for videos even if the model shuffled timestamps.
  if (opts.withTimestamps && sections.every((s) => s.timestamp)) {
    sections = [...sections].sort((a, b) => a.timestamp!.seconds - b.timestamp!.seconds);
  }
  const breakdown = BreakdownSchema.parse({ sections });

  const seen = new Set<string>();
  const terms = out.terms.filter((t) => {
    const k = t.term.trim().toLowerCase();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const jargon = JargonSchema.parse({ terms });
  return { tldr, breakdown, jargon };
}

export function digestOf(breakdown: Breakdown, max = 6000): string {
  return breakdown.sections
    .map((s) => `- ${s.heading}: ${s.summary}`)
    .join("\n")
    .slice(0, max);
}

/**
 * Stage A streams the source understanding. The moment a complete `subject`
 * appears, Stage B's timeline research starts in parallel. Blind-spot research
 * needs the full breakdown, so it starts as soon as Stage A finishes.
 * Stage B failures degrade gracefully to a `sectionError` event.
 */
export async function runReportPipeline(args: PipelineArgs): Promise<PipelineResult> {
  const { ai, input, title, url, emit, signal } = args;
  let timelineTask: Promise<Settled<GroundedResult<TimelineOutput>>> | undefined;
  let subject: string | undefined;

  const startTimeline = (s: string) => {
    if (timelineTask) return;
    subject = s;
    const ctx: SourceContext = { title, subject: s, url };
    timelineTask = settle(ai.researchTimeline(ctx, signal));
  };

  emit({ type: "status", data: { stage: "understanding", message: "Reading and understanding the source…" } });
  const stageA = await ai.understand(
    input,
    {
      onSubject: (s) => {
        startTimeline(s);
        emit({ type: "status", data: { stage: "researching", message: `Researching the history and future of “${s}”…` } });
      },
      onPitch: (pitch) => emit({ type: "partial", data: { key: "tldr", pitch } }),
    },
    signal,
  );

  const withTimestamps = input.kind === "youtube" && stageA.ingestMode !== "fallback";
  const { tldr, breakdown, jargon } = mapStageA(stageA.output, { withTimestamps, durationSec: args.durationSec });
  startTimeline(tldr.subject);

  emit({ type: "section", data: { key: "tldr", data: tldr } });
  emit({ type: "section", data: { key: "breakdown", data: breakdown } });
  emit({ type: "section", data: { key: "jargon", data: jargon } });

  const ctx: SourceContext = { title, subject: subject ?? tldr.subject, url };
  const blindTask = settle(ai.researchBlindSpots(ctx, digestOf(breakdown), signal));
  emit({ type: "status", data: { stage: "researching", message: "Checking what the source might have missed…" } });

  let usage = stageA.usage;

  let timeline: Timeline | null = null;
  const t = await timelineTask!;
  if (t.ok) {
    const parsed = TimelineSchema.safeParse({ ...t.value.output, sources: t.value.sources });
    if (parsed.success) {
      timeline = parsed.data;
      usage = addUsage(usage, t.value.usage);
      emit({ type: "section", data: { key: "timeline", data: timeline } });
    } else {
      emit({ type: "sectionError", data: { key: "timeline", message: "The timeline research came back malformed." } });
    }
  } else {
    if (signal.aborted) throw toAppError(t.error);
    emit({ type: "sectionError", data: { key: "timeline", message: toAppError(t.error).message } });
  }

  let blindSpots: BlindSpots | null = null;
  const b = await blindTask;
  if (b.ok) {
    const parsed = BlindSpotsSchema.safeParse({ ...b.value.output, sources: b.value.sources });
    if (parsed.success) {
      blindSpots = parsed.data;
      usage = addUsage(usage, b.value.usage);
      emit({ type: "section", data: { key: "blindSpots", data: blindSpots } });
    } else {
      emit({ type: "sectionError", data: { key: "blindSpots", message: "The blind-spot check came back malformed." } });
    }
  } else {
    if (signal.aborted) throw toAppError(b.error);
    emit({ type: "sectionError", data: { key: "blindSpots", message: toAppError(b.error).message } });
  }

  emit({ type: "status", data: { stage: "finalizing", message: "Saving your report…" } });
  return {
    report: { schemaVersion: REPORT_SCHEMA_VERSION, tldr, breakdown, timeline, jargon, blindSpots },
    ingestMode: stageA.ingestMode,
    modelId: stageA.modelId,
    usage,
  };
}
