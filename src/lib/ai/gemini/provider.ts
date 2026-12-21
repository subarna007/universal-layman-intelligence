import "server-only";
import { MediaProcessing, type Content, type GenerateContentResponse, type Part } from "@google/genai";
import { Allow, parse as parsePartialJson } from "partial-json";
import type { z } from "zod";
import { getEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { toGeminiJsonSchema } from "@/lib/ai/json-schema";
import { withRetry } from "@/lib/retry";
import {
  answerPrompt,
  blindSpotsResearchPrompt,
  BlindSpotsOutputSchema,
  STRUCTURE_SYSTEM_PROMPT,
  StageAOutputSchema,
  stageASystemPrompt,
  stageAUserPrompt,
  synthesizeFromSnippetsPrompt,
  timelineResearchPrompt,
  TimelineOutputSchema,
  wrapMarkdownSource,
  type SourceContext,
  type StageAOutput,
} from "@/lib/ai/prompts";
import type {
  AIProvider,
  GroundedResult,
  UnderstandCallbacks,
  UnderstandInput,
  UnderstandResult,
} from "@/lib/ai/provider";
import {
  addUsage,
  apiStatus,
  geminiRetry,
  getGemini,
  groundingSources,
  isRetryableGeminiError,
  runWithModelFallback,
  responseText,
  toGeminiAppError,
  usageOf,
  type Usage,
} from "./client";

const STAGE_A_JSON_SCHEMA = toGeminiJsonSchema(StageAOutputSchema);
const MIN_FALLBACK_DESCRIPTION = 300;

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

const COMPLETE_SUBJECT = /^\s*\{\s*"subject"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,/;

/** Pull a complete `subject` and a growing `pitch` out of streamed JSON text. */
export function readPartialStageA(textSoFar: string): { subject?: string; pitch?: string } {
  const out: { subject?: string; pitch?: string } = {};
  // The subject is final once its closing quote and the following comma have arrived.
  const m = COMPLETE_SUBJECT.exec(textSoFar);
  if (m?.[1] !== undefined) {
    try {
      const subject = (JSON.parse(`"${m[1]}"`) as string).trim();
      if (subject.length >= 2) out.subject = subject;
    } catch {
      // malformed escape: wait for the full parse
    }
  }
  let parsed: unknown;
  try {
    parsed = parsePartialJson(textSoFar, Allow.ALL);
  } catch {
    return out;
  }
  if (parsed && typeof parsed === "object" && typeof (parsed as Record<string, unknown>).pitch === "string") {
    out.pitch = (parsed as Record<string, string>).pitch;
  }
  return out;
}

export function parseStageA(raw: string): StageAOutput {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "");
  let json: unknown;
  try {
    json = JSON.parse(cleaned);
  } catch (e) {
    throw new AppError("AI_INVALID_OUTPUT", "The AI returned an incomplete report. Please try again.", { cause: e });
  }
  const result = StageAOutputSchema.safeParse(json);
  if (!result.success) {
    throw new AppError("AI_INVALID_OUTPUT", "The AI returned a report in the wrong shape. Please try again.", {
      cause: result.error,
    });
  }
  return result.data;
}

export class GeminiProvider implements AIProvider {
  private get env() {
    return getEnv();
  }

  async understand(input: UnderstandInput, cb: UnderstandCallbacks, signal: AbortSignal): Promise<UnderstandResult> {
    if (input.kind === "document") {
      const { doc } = input;
      const model = this.env.GEMINI_TEXT_MODEL;
      const parts: Part[] =
        doc.kind === "pdf"
          ? [{ inlineData: { mimeType: "application/pdf", data: doc.base64 } }, { text: stageAUserPrompt(doc.title) }]
          : [{ text: wrapMarkdownSource(doc.title, doc.finalUrl, doc.markdown) }, { text: stageAUserPrompt(doc.title) }];
      return this.streamStageA(model, stageASystemPrompt(doc.kind), parts, "text", cb, signal);
    }

    const { watchUrl, meta } = input;
    const model = this.env.GEMINI_VIDEO_MODEL;
    const videoPart = (mode: "agentic" | "static"): Part => buildYouTubePart(watchUrl, mode);
    const userText: Part = { text: stageAUserPrompt(meta.title) };
    const system = stageASystemPrompt("youtube");

    const tryMode = async (mode: "agentic" | "static") =>
      this.streamStageA(model, system, [videoPart(mode), userText], mode, cb, signal);

    // 1) Agentic → 2) static frame sampling → 3) metadata-only fallback.
    const order = videoModeOrder(this.env.VIDEO_PROCESSING, meta.durationSec, this.env.LONG_VIDEO_MINUTES);
    const failures: string[] = [];
    const note = (mode: string, e: unknown) => {
      const reason = describeGeminiError(e);
      failures.push(`${mode}: ${reason}`);
      console.warn(`[video] ${mode} ingestion failed for ${watchUrl} on ${model}: ${reason}`);
    };
    for (const mode of order) {
      try {
        return await tryMode(mode);
      } catch (e) {
        note(mode, e);
        if (signal.aborted || !isVideoInputFailure(e)) throw toGeminiAppError(e, model);
      }
    }

    if ((meta.description?.length ?? 0) < MIN_FALLBACK_DESCRIPTION) {
      const lastReason = failures.at(-1)?.split(": ").slice(1).join(": ");
      throw new AppError(
        "VIDEO_UNAVAILABLE",
        `The AI couldn't watch this video${lastReason ? ` (Gemini said: ${lastReason})` : ""}, and there isn't enough description text to analyze instead. Setting YOUTUBE_API_KEY enables a description-based fallback.`,
      );
    }
    const fallbackText = `Video title: ${meta.title}\nChannel: ${meta.author ?? "unknown"}\n\nCreator's description:\n<source>\n${meta.description}\n</source>`;
    return this.streamStageA(
      this.env.GEMINI_TEXT_MODEL,
      stageASystemPrompt("fallback"),
      [{ text: fallbackText }, userText],
      "fallback",
      cb,
      signal,
    );
  }

  private async streamStageA(
    model: string,
    systemInstruction: string,
    parts: Part[],
    ingestMode: UnderstandResult["ingestMode"],
    cb: UnderstandCallbacks,
    signal: AbortSignal,
  ): Promise<UnderstandResult> {
    const ai = getGemini();
    const contents: Content[] = [{ role: "user", parts }];
    let subjectSent = false;
    let lastPitchLen = 0;

    // Each attempt gets its own ceiling so one stuck call can't eat the whole request.
    const run = async (modelName: string) => {
      let text = "";
      let last: GenerateContentResponse | undefined;
      const callSignal = AbortSignal.any([signal, AbortSignal.timeout(this.env.GEMINI_CALL_TIMEOUT_MS)]);
      const stream = await ai.models.generateContentStream({
        model: modelName,
        contents,
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          responseJsonSchema: STAGE_A_JSON_SCHEMA,
          temperature: 0.4,
          abortSignal: callSignal,
        },
      });
      for await (const chunk of stream) {
        last = chunk;
        const piece = responseText(chunk);
        if (!piece) continue;
        text += piece;
        const partial = readPartialStageA(text);
        if (partial.subject && !subjectSent) {
          subjectSent = true;
          cb.onSubject?.(partial.subject);
        }
        if (partial.pitch && partial.pitch.length - lastPitchLen >= 24) {
          lastPitchLen = partial.pitch.length;
          cb.onPitch?.(partial.pitch);
        }
      }
      return { text, last };
    };

    // Retry 429/5xx with short backoff, then switch to the fallback model —
    // both only while nothing has been streamed to the user yet.
    let modelUsed = model;
    const { text, last } = await runWithModelFallback(
      model,
      this.env.GEMINI_FALLBACK_MODEL,
      (m) => {
        modelUsed = m;
        return withRetry(() => run(m), {
          attempts: 3,
          baseDelayMs: 1_000,
          maxDelayMs: 4_000,
          signal,
          shouldRetry: (e) => !subjectSent && isRetryableGeminiError(e) && !isTimeout(e),
        });
      },
      () => !subjectSent && !signal.aborted,
    );
    const output = parseStageA(text);
    if (!subjectSent) cb.onSubject?.(output.subject);
    cb.onPitch?.(output.pitch);
    return { output, ingestMode, modelId: modelUsed, usage: usageOf(last) };
  }

  /** Retry a non-streaming call on 429/5xx, then try the fallback model once. */
  private withFallback<T>(primary: string, signal: AbortSignal, call: (model: string) => Promise<T>): Promise<T> {
    return runWithModelFallback(
      primary,
      this.env.GEMINI_FALLBACK_MODEL,
      (m) => geminiRetry(() => call(m), signal),
      () => !signal.aborted,
    );
  }

  /** Grounded research call followed by a cheap structuring call. */
  private async groundedStructured<S extends z.ZodType>(
    prompt: string,
    schema: S,
    signal: AbortSignal,
    maxSources: number,
  ): Promise<GroundedResult<z.infer<S>>> {
    const ai = getGemini();
    const researchModel = this.env.GEMINI_TEXT_MODEL;
    const research = await this.withFallback(researchModel, signal, (m) =>
        ai.models.generateContent({
          model: m,
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          config: { tools: [{ googleSearch: {} }], temperature: 0.3, abortSignal: signal },
        }),
    ).catch((e: unknown) => {
      throw toGeminiAppError(e, researchModel);
    });
    const notes = responseText(research);
    if (!notes.trim()) throw new AppError("AI_INVALID_OUTPUT", "The research step returned nothing.");

    const structured = await this.structure(notes, schema, signal);
    return {
      output: structured.output,
      sources: groundingSources(research, maxSources),
      usage: addUsage(usageOf(research), structured.usage),
    };
  }

  private async structure<S extends z.ZodType>(
    notes: string,
    schema: S,
    signal: AbortSignal,
  ): Promise<{ output: z.infer<S>; usage: Usage }> {
    const ai = getGemini();
    const model = this.env.GEMINI_STRUCTURE_MODEL;
    const res = await this.withFallback(model, signal, (m) =>
        ai.models.generateContent({
          model: m,
          contents: [{ role: "user", parts: [{ text: `Research notes:\n${notes}` }] }],
          config: {
            systemInstruction: STRUCTURE_SYSTEM_PROMPT,
            responseMimeType: "application/json",
            responseJsonSchema: toGeminiJsonSchema(schema),
            temperature: 0.1,
            abortSignal: signal,
          },
        }),
    ).catch((e: unknown) => {
      throw toGeminiAppError(e, model);
    });
    let json: unknown;
    try {
      json = JSON.parse(responseText(res));
    } catch (e) {
      throw new AppError("AI_INVALID_OUTPUT", "The AI returned malformed research.", { cause: e });
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new AppError("AI_INVALID_OUTPUT", "The AI returned research in the wrong shape.", { cause: parsed.error });
    }
    return { output: parsed.data as z.infer<S>, usage: usageOf(res) };
  }

  researchTimeline(ctx: SourceContext, signal: AbortSignal) {
    return this.groundedStructured(timelineResearchPrompt(ctx, today()), TimelineOutputSchema, signal, 10);
  }

  researchBlindSpots(ctx: SourceContext, digest: string, signal: AbortSignal) {
    return this.groundedStructured(blindSpotsResearchPrompt(ctx, digest, today()), BlindSpotsOutputSchema, signal, 8);
  }

  async answer(query: string, context: string | undefined, signal: AbortSignal): Promise<GroundedResult<string>> {
    const ai = getGemini();
    const model = this.env.GEMINI_TEXT_MODEL;
    const res = await this.withFallback(model, signal, (m) =>
        ai.models.generateContent({
          model: m,
          contents: [{ role: "user", parts: [{ text: answerPrompt(query, context, today()) }] }],
          config: { tools: [{ googleSearch: {} }], temperature: 0.3, abortSignal: signal },
        }),
    ).catch((e: unknown) => {
      throw toGeminiAppError(e, model);
    });
    return { output: responseText(res).trim(), sources: groundingSources(res, 8), usage: usageOf(res) };
  }

  async synthesize(query: string, snippets: string, signal: AbortSignal): Promise<string> {
    const ai = getGemini();
    const model = this.env.GEMINI_STRUCTURE_MODEL;
    const res = await this.withFallback(model, signal, (m) =>
        ai.models.generateContent({
          model: m,
          contents: [{ role: "user", parts: [{ text: synthesizeFromSnippetsPrompt(query, snippets) }] }],
          config: { temperature: 0.2, abortSignal: signal },
        }),
    ).catch((e: unknown) => {
      throw toGeminiAppError(e, model);
    });
    return responseText(res).trim();
  }
}

/**
 * Which video modes to try, in order. Static (fixed frame sampling) is Gemini's
 * default YouTube path and the fastest for normal-length videos; agentic
 * (model-driven navigation) cuts tokens on long videos but takes longer.
 * Each mode falls back to the other if the API rejects the input.
 */
export function videoModeOrder(
  setting: "auto" | "agentic" | "static",
  durationSec: number | null,
  longVideoMinutes: number,
): ("agentic" | "static")[] {
  if (setting === "agentic") return ["agentic", "static"];
  if (setting === "static") return ["static", "agentic"];
  const isLong = durationSec !== null && durationSec > longVideoMinutes * 60;
  return isLong ? ["agentic", "static"] : ["static", "agentic"];
}

/**
 * The video part for a public YouTube URL.
 * - Agentic: Gemini requires a mime type whenever `mediaProcessing` is set
 *   ("mime_type must be set when media_processing is specified").
 * - Static: omit `mediaProcessing` entirely so Gemini uses its default
 *   YouTube ingestion, which needs only the URL.
 */
export function buildYouTubePart(watchUrl: string, mode: "agentic" | "static"): Part {
  return mode === "agentic"
    ? { fileData: { fileUri: watchUrl, mimeType: "video/mp4" }, mediaProcessing: MediaProcessing.AGENTIC }
    : { fileData: { fileUri: watchUrl } };
}

/** Short, key-free summary of a Gemini failure for logs and user messages. */
export function describeGeminiError(e: unknown): string {
  const status = apiStatus(e);
  let message = e instanceof Error ? e.message : String(e);
  // The SDK often embeds the API's JSON error body; prefer its message field.
  const embedded = /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(message);
  if (embedded?.[1]) message = embedded[1].replace(/\\n/g, " ");
  if (e instanceof AppError) message = `${e.code}: ${e.message}`;
  message = message.replace(/key=[^&\s"]+/gi, "key=REDACTED").replace(/\s+/g, " ").trim().slice(0, 240);
  return status ? `${status} ${message}` : message;
}

function isTimeout(e: unknown): boolean {
  return e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
}

/** Errors that mean "this video couldn't be ingested this way", worth a fallback. */
function isVideoInputFailure(e: unknown): boolean {
  if (e instanceof AppError) return e.code === "AI_INVALID_OUTPUT";
  const status = apiStatus(e);
  // 404 is deliberately excluded: it means a wrong model name, which a fallback would only hide.
  return status === 400 || status === 403 || status === 413 || status === 422;
}

let instance: AIProvider | undefined;
export function getAIProvider(): AIProvider {
  instance ??= new GeminiProvider();
  return instance;
}
export function setAIProviderForTests(p: AIProvider | undefined): void {
  instance = p;
}
