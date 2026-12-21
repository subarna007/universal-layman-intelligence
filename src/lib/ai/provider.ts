import type { IngestMode } from "@/db/repository";
import type { IngestedDocument } from "@/lib/ingest/readers";
import type { YouTubeMeta } from "@/lib/ingest/youtube-meta";
import type { SourceRef } from "@/lib/schemas/report";
import type { Usage } from "./gemini/client";
import type { BlindSpotsOutput, SourceContext, StageAOutput, TimelineOutput } from "./prompts";

export type UnderstandInput =
  | { kind: "youtube"; watchUrl: string; meta: YouTubeMeta }
  | { kind: "document"; doc: IngestedDocument };

export interface UnderstandCallbacks {
  /** Fired once, as soon as the streamed JSON contains a complete `subject`. */
  onSubject?: (subject: string) => void;
  /** Fired as the TL;DR pitch grows. */
  onPitch?: (pitch: string) => void;
}

export interface UnderstandResult {
  output: StageAOutput;
  ingestMode: IngestMode;
  modelId: string;
  usage: Usage;
}

export interface GroundedResult<T> {
  output: T;
  sources: SourceRef[];
  usage: Usage;
}

/**
 * Everything the report pipeline needs from an AI vendor. Route handlers and
 * UI never import a vendor SDK directly — swap implementations here.
 */
export interface AIProvider {
  understand(input: UnderstandInput, cb: UnderstandCallbacks, signal: AbortSignal): Promise<UnderstandResult>;
  researchTimeline(ctx: SourceContext, signal: AbortSignal): Promise<GroundedResult<TimelineOutput>>;
  researchBlindSpots(ctx: SourceContext, digest: string, signal: AbortSignal): Promise<GroundedResult<BlindSpotsOutput>>;
  /** Short grounded answer for the deep-dive search panel. */
  answer(query: string, context: string | undefined, signal: AbortSignal): Promise<GroundedResult<string>>;
  /** Answer strictly from provided snippets (used with Serper/Brave results). */
  synthesize(query: string, snippets: string, signal: AbortSignal): Promise<string>;
}
