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
export const REPORT_SCHEMA_VERSION = 1;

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

export const EraSchema = z.object({
  headline: text(120),
  narrative: text(900),
  keyFacts: list(text(200), 5),
  timeframe: text(40),
});
export type Era = z.infer<typeof EraSchema>;

export const ConfidenceSchema = z.enum(["speculative", "likely", "well-established"]);

export const TimelineSchema = z.object({
  topic: text(120),
  past: EraSchema,
  present: EraSchema,
  future: EraSchema.extend({ confidence: ConfidenceSchema }),
  sources: list(SourceRefSchema, 10),
});
export type Timeline = z.infer<typeof TimelineSchema>;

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

export const BlindSpotKindSchema = z.enum(["omission", "oversimplification", "counterpoint", "bias", "outdated"]);
export const SeveritySchema = z.enum(["minor", "notable", "major"]);

export const BlindSpotsSchema = z.object({
  items: list(
    z.object({
      kind: BlindSpotKindSchema,
      point: text(400),
      severity: SeveritySchema,
    }),
    8,
  ),
  sources: list(SourceRefSchema, 8),
});
export type BlindSpots = z.infer<typeof BlindSpotsSchema>;

export const LaymanReportSchema = z.object({
  schemaVersion: z.literal(REPORT_SCHEMA_VERSION),
  tldr: TldrSchema,
  breakdown: BreakdownSchema,
  timeline: TimelineSchema.nullable(),
  jargon: JargonSchema,
  blindSpots: BlindSpotsSchema.nullable(),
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

/** Plain-English reading time at ~220 wpm, minimum 30 s. */
export function estimateReadingTimeSec(...chunks: string[]): number {
  const words = chunks.join(" ").split(/\s+/).filter(Boolean).length;
  return Math.max(30, Math.round((words / 220) * 60));
}
