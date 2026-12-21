import type { IngestMode } from "@/db/repository";
import { AppError } from "@/lib/errors";
import {
  AudioSchema,
  BreakdownSchema,
  estimateReadingTimeSec,
  estimateSpeechSec,
  GraphSchema,
  JargonSchema,
  REPORT_SCHEMA_VERSION,
  TldrSchema,
  toTimestamp,
  type Audio,
  type Breakdown,
  type Graph,
  type Jargon,
  type LaymanReport,
  type Tldr,
} from "@/lib/schemas/report";
import type { StreamEvent } from "@/lib/sse";
import type { Usage } from "./gemini/client";
import type { StageAOutput } from "./prompts";
import type { AIProvider, UnderstandInput } from "./provider";

export interface PipelineArgs {
  ai: AIProvider;
  input: UnderstandInput;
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

export interface MappedStageA {
  tldr: Tldr;
  breakdown: Breakdown;
  jargon: Jargon;
  graph: Graph | null;
  audio: Audio | null;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "node";

/** Normalise model-written node ids so edges still resolve. */
function normaliseGraph(raw: StageAOutput["graph"]): unknown {
  const idMap = new Map<string, string>();
  const used = new Set<string>();
  const nodes = raw.nodes.map((n, i) => {
    let id = slug(n.id || n.label);
    while (used.has(id)) id = `${id.slice(0, 36)}-${i}`;
    used.add(id);
    idMap.set(n.id, id);
    return { id, label: n.label, detail: n.detail };
  });
  const edges = raw.edges.map((e) => ({ from: idMap.get(e.from) ?? slug(e.from), to: idMap.get(e.to) ?? slug(e.to), label: e.label }));
  return { nodes, edges };
}

export function mapStageA(out: StageAOutput, opts: { withTimestamps: boolean; durationSec: number | null }): MappedStageA {
  const tldr = TldrSchema.parse({
    subject: out.subject,
    pitch: out.pitch,
    // Never fail a whole report over an empty "why it matters".
    whyItMatters: out.whyItMatters.trim() || out.pitch.split(/(?<=[.!?])\s/)[0] || out.subject,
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

  // Graph and audio are enhancements: a malformed one is dropped, never fatal.
  const graphParsed = GraphSchema.safeParse(normaliseGraph(out.graph));
  const graph = graphParsed.success && graphParsed.data.nodes.length >= 2 ? graphParsed.data : null;
  const script = out.audioScript.replace(/[*_#`>]/g, "").replace(/\s+/g, " ").trim();
  const audioParsed = AudioSchema.safeParse({ script, durationSec: estimateSpeechSec(script) });
  const audio = audioParsed.success ? audioParsed.data : null;

  return { tldr, breakdown, jargon, graph, audio };
}

/**
 * One streamed Gemini call produces the whole report. The TL;DR streams in as
 * it is written; the remaining sections are validated and sent when it ends.
 */
export async function runReportPipeline(args: PipelineArgs): Promise<PipelineResult> {
  const { ai, input, emit, signal } = args;

  emit({ type: "status", data: { stage: "understanding", message: "Reading and understanding the source…" } });
  const stageA = await ai.understand(
    input,
    {
      onSubject: (s) =>
        emit({ type: "status", data: { stage: "understanding", message: `Explaining “${s}” in plain English…` } }),
      onPitch: (pitch) => emit({ type: "partial", data: { key: "tldr", pitch } }),
      onStatus: (message) => emit({ type: "status", data: { stage: "understanding", message } }),
    },
    signal,
  );

  const withTimestamps = input.kind === "youtube" && stageA.ingestMode !== "fallback";
  let mapped: MappedStageA;
  try {
    mapped = mapStageA(stageA.output, { withTimestamps, durationSec: args.durationSec });
  } catch (e) {
    // A shape problem in model output is a retryable AI error, never a crash.
    console.warn("[pipeline] model output failed validation:", e instanceof Error ? e.message.slice(0, 400) : e);
    throw new AppError("AI_INVALID_OUTPUT", "The AI returned an incomplete report. Please try again.", { cause: e });
  }

  emit({ type: "section", data: { key: "tldr", data: mapped.tldr } });
  emit({ type: "section", data: { key: "breakdown", data: mapped.breakdown } });
  if (mapped.audio) emit({ type: "section", data: { key: "audio", data: mapped.audio } });
  if (mapped.graph) emit({ type: "section", data: { key: "graph", data: mapped.graph } });
  emit({ type: "section", data: { key: "jargon", data: mapped.jargon } });
  emit({ type: "status", data: { stage: "finalizing", message: "Saving your report…" } });

  return {
    report: { schemaVersion: REPORT_SCHEMA_VERSION, ...mapped },
    ingestMode: stageA.ingestMode,
    modelId: stageA.modelId,
    usage: stageA.usage,
  };
}
