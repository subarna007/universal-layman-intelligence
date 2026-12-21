import type { IngestMode } from "@/db/repository";
import type { IngestedDocument } from "@/lib/ingest/readers";
import type { YouTubeMeta } from "@/lib/ingest/youtube-meta";
import type { SourceRef } from "@/lib/schemas/report";
import type { Usage } from "./gemini/client";
import type { StageAOutput } from "./prompts";

export type UnderstandInput =
  /** `transcript`: "[MM:SS] text" captions; when present, the fast text path is used. */
  | { kind: "youtube"; watchUrl: string; meta: YouTubeMeta; transcript: string | null }
  | { kind: "document"; doc: IngestedDocument };

export interface UnderstandCallbacks {
  /** Fired once, as soon as the streamed JSON contains a complete `subject`. */
  onSubject?: (subject: string) => void;
  /** Fired as the TL;DR pitch grows. */
  onPitch?: (pitch: string) => void;
  /** Live progress for the user: retries, model switches, path changes. */
  onStatus?: (message: string) => void;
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
  /** Short grounded answer for the deep-dive search panel. */
  answer(query: string, context: string | undefined, signal: AbortSignal): Promise<GroundedResult<string>>;
  /** Answer strictly from provided snippets (used with Serper/Brave results). */
  synthesize(query: string, snippets: string, signal: AbortSignal): Promise<string>;
}
