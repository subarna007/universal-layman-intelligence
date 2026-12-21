import { z } from "zod";
import {
  BlindSpotsSchema,
  BreakdownSchema,
  JargonSchema,
  TimelineSchema,
  TldrSchema,
} from "@/lib/schemas/report";

/** Typed Server-Sent Events contract shared by /api/analyze and the client hook. */
export const SourceMetaSchema = z.object({
  reportId: z.string(),
  sourceKind: z.enum(["youtube", "web", "pdf"]),
  normalizedUrl: z.string(),
  title: z.string(),
  author: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  durationSec: z.number().int().nullable(),
  videoId: z.string().nullable(),
  startSec: z.number().int().nullable(),
  cached: z.boolean(),
  ingestMode: z.enum(["agentic", "static", "fallback", "text"]).nullable(),
});
export type SourceMeta = z.infer<typeof SourceMetaSchema>;

export const STAGES = ["ingesting", "understanding", "researching", "finalizing"] as const;
export type Stage = (typeof STAGES)[number];

export const SectionEventSchema = z.discriminatedUnion("key", [
  z.object({ key: z.literal("tldr"), data: TldrSchema }),
  z.object({ key: z.literal("breakdown"), data: BreakdownSchema }),
  z.object({ key: z.literal("jargon"), data: JargonSchema }),
  z.object({ key: z.literal("timeline"), data: TimelineSchema }),
  z.object({ key: z.literal("blindSpots"), data: BlindSpotsSchema }),
]);
export type SectionEvent = z.infer<typeof SectionEventSchema>;
export type SectionKey = SectionEvent["key"];

export const StreamEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("meta"), data: SourceMetaSchema }),
  z.object({ type: z.literal("status"), data: z.object({ stage: z.enum(STAGES), message: z.string() }) }),
  z.object({ type: z.literal("partial"), data: z.object({ key: z.literal("tldr"), pitch: z.string() }) }),
  z.object({ type: z.literal("section"), data: SectionEventSchema }),
  z.object({
    type: z.literal("sectionError"),
    data: z.object({ key: z.enum(["timeline", "blindSpots"]), message: z.string() }),
  }),
  z.object({
    type: z.literal("error"),
    data: z.object({
      code: z.string(),
      message: z.string(),
      retryable: z.boolean(),
      retryAfterSec: z.number().optional(),
    }),
  }),
  z.object({
    type: z.literal("done"),
    data: z.object({
      reportId: z.string(),
      cached: z.boolean(),
      tokensIn: z.number().int().nullable(),
      tokensOut: z.number().int().nullable(),
    }),
  }),
]);
export type StreamEvent = z.infer<typeof StreamEventSchema>;

const encoder = new TextEncoder();

export function encodeEvent(event: StreamEvent): Uint8Array {
  return encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`);
}

export function encodeComment(text: string): Uint8Array {
  return encoder.encode(`: ${text}\n\n`);
}

/**
 * Incremental SSE parser. Feed it decoded text chunks; it returns complete,
 * schema-validated events and silently drops comments (heartbeats).
 */
export class SseParser {
  private buffer = "";

  push(chunk: string): StreamEvent[] {
    this.buffer += chunk.replace(/\r\n/g, "\n");
    const out: StreamEvent[] = [];
    let idx: number;
    while ((idx = this.buffer.indexOf("\n\n")) !== -1) {
      const block = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 2);
      const parsed = parseBlock(block);
      if (parsed) out.push(parsed);
    }
    return out;
  }
}

function parseBlock(block: string): StreamEvent | null {
  let type: string | undefined;
  const dataLines: string[] = [];
  for (const line of block.split("\n")) {
    if (line.startsWith(":")) continue;
    if (line.startsWith("event:")) type = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
  }
  if (!type || dataLines.length === 0) return null;
  try {
    const result = StreamEventSchema.safeParse({ type, data: JSON.parse(dataLines.join("\n")) });
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
