import { z } from "zod";

/**
 * The Layman Intelligence Report contract.
 *
 * Bump REPORT_SCHEMA_VERSION on any breaking change: cached rows with an older
 * version are treated as cache misses and regenerated.
 *
 * Strings and arrays use `.overwrite()` to clamp over-long model output instead
 * of failing the whole report, while still emitting maxLength/maxItems in JSON
 * Schema so the model is told the limits up front.
 */
export const REPORT_SCHEMA_VERSION = 2;

export const text = (max: number, min = 1) =>
  z
    .string()
    .overwrite((s) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s.trim()))
    .min(min)
    .max(max);

export const list = <T extends z.ZodType>(item: T, max: number, min = 0) =>
  z
    .array(item)
    .overwrite((a) => a.slice(0, max))
    .min(min)
    .max(max);

export const TimestampSchema = z.object({
  seconds: z.int().nonnegative(),
  label: z.string().regex(/^\d{1,2}:\d{2}(:\d{2})?$/),
});
export type Timestamp = z.infer<typeof TimestampSchema>;

export const SourceRefSchema = z.object({
  title: z.string().min(1),
  url: z.url({ protocol: /^https?$/ }),
  domain: z.string(),
});
export type SourceRef = z.infer<typeof SourceRefSchema>;

export const TldrSchema = z.object({
  subject: text(120, 2),
  pitch: text(700, 20),
  whyItMatters: text(300),
  readingTimeSec: z.int().positive(),
});
export type Tldr = z.infer<typeof TldrSchema>;

export const BreakdownSectionSchema = z.object({
  heading: text(90),
  summary: text(1200),
  keyPoints: list(text(220), 6),
  timestamp: TimestampSchema.nullable(),
  exploreQueries: list(text(80), 3),
});

export const BreakdownSchema = z.object({
  sections: list(BreakdownSectionSchema, 12, 1),
});
export type Breakdown = z.infer<typeof BreakdownSchema>;

export const JargonTermSchema = z.object({
  term: text(60),
  expansion: text(120).nullable(),
  plainMeaning: text(240),
  analogy: text(240),
  searchQuery: text(100),
});
export type JargonTerm = z.infer<typeof JargonTermSchema>;

export const JargonSchema = z.object({
  terms: list(JargonTermSchema, 20),
});
export type Jargon = z.infer<typeof JargonSchema>;

/** A ~2-minute spoken explainer, read aloud in the browser. */
export const AudioSchema = z.object({
  script: text(2600, 200),
  /** Estimated listening time at a natural pace. */
  durationSec: z.int().positive(),
});
export type Audio = z.infer<typeof AudioSchema>;

export const GraphNodeSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  label: text(48),
  detail: text(200),
});

export const GraphEdgeSchema = z.object({
  from: z.string(),
  to: z.string(),
  label: text(48),
});

/** Concept map: how the source's key ideas connect. The first node is the core subject. */
export const GraphSchema = z
  .object({
    nodes: list(GraphNodeSchema, 10, 2),
    edges: list(GraphEdgeSchema, 16),
  })
  .transform((g) => {
    const ids = new Set(g.nodes.map((n) => n.id));
    // Drop edges pointing at unknown nodes or at themselves, and duplicates.
    const seen = new Set<string>();
    const edges = g.edges.filter((e) => {
      const key = `${e.from}>${e.to}`;
      if (e.from === e.to || !ids.has(e.from) || !ids.has(e.to) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return { nodes: g.nodes, edges };
  });
export type Graph = z.infer<typeof GraphSchema>;

export const LaymanReportSchema = z.object({
  schemaVersion: z.literal(REPORT_SCHEMA_VERSION),
  tldr: TldrSchema,
  breakdown: BreakdownSchema,
  jargon: JargonSchema,
  graph: GraphSchema.nullable(),
  audio: AudioSchema.nullable(),
});
export type LaymanReport = z.infer<typeof LaymanReportSchema>;

/* ------------------------------------------------------------------------ */
/* Helpers                                                                   */
/* ------------------------------------------------------------------------ */

export function formatTimestamp(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => n.toString().padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

/** Build a Timestamp, clamped to the media duration when known. Returns null for invalid input. */
export function toTimestamp(seconds: number | null | undefined, durationSec?: number | null): Timestamp | null {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return null;
  let s = Math.floor(seconds);
  if (durationSec && durationSec > 0) {
    if (s > durationSec + 5) return null; // clearly hallucinated
    s = Math.min(s, Math.max(0, durationSec - 1));
  }
  return { seconds: s, label: formatTimestamp(s) };
}

/** Spoken duration at ~150 words per minute. */
export function estimateSpeechSec(script: string): number {
  const words = script.split(/\s+/).filter(Boolean).length;
  return Math.max(15, Math.round((words / 150) * 60));
}

/** Plain-English reading time at ~220 wpm, minimum 30 s. */
export function estimateReadingTimeSec(...chunks: string[]): number {
  const words = chunks.join(" ").split(/\s+/).filter(Boolean).length;
  return Math.max(30, Math.round((words / 220) * 60));
}
