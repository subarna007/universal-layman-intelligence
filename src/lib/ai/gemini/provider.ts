import "server-only";
import { MediaProcessing, MediaResolution, ThinkingLevel, type Content, type GenerateContentResponse, type Part } from "@google/genai";
import { Allow, parse as parsePartialJson } from "partial-json";
import { getEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { toGeminiJsonSchema } from "@/lib/ai/json-schema";
import {
  answerPrompt,
  StageAOutputSchema,
  stageASystemPrompt,
  stageAUserPrompt,
  synthesizeFromSnippetsPrompt,
  wrapMarkdownSource,
  wrapTranscriptSource,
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
  apiStatus,
  geminiRetry,
  getGemini,
  groundingSources,
  isOverloadError,
  runWithModelFallback,
  responseText,
  toGeminiAppError,
  usageOf,
} from "./client";

const STAGE_A_JSON_SCHEMA = toGeminiJsonSchema(StageAOutputSchema);

/** Used only if a model refuses structured output: the same contract, as instructions. */
const SCHEMA_IN_PROMPT = `Respond with ONE JSON object (no markdown fences) matching this JSON Schema exactly:\n${JSON.stringify(STAGE_A_JSON_SCHEMA)}`;

const MEDIA_RESOLUTION = {
  low: MediaResolution.MEDIA_RESOLUTION_LOW,
  medium: MediaResolution.MEDIA_RESOLUTION_MEDIUM,
  high: MediaResolution.MEDIA_RESOLUTION_HIGH,
} as const;

const THINKING_LEVEL = {
  minimal: ThinkingLevel.MINIMAL,
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
} as const;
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
    try {
      return await this.understandSource(input, cb, signal);
    } catch (e) {
      throw toGeminiAppError(e, this.env.GEMINI_TEXT_MODEL);
    }
  }

  private async understandSource(input: UnderstandInput, cb: UnderstandCallbacks, signal: AbortSignal): Promise<UnderstandResult> {
    if (input.kind === "document") {
      const { doc } = input;
      const parts: Part[] =
        doc.kind === "pdf"
          ? [{ inlineData: { mimeType: "application/pdf", data: doc.base64 } }, { text: stageAUserPrompt(doc.title) }]
          : [{ text: wrapMarkdownSource(doc.title, doc.finalUrl, doc.markdown) }, { text: stageAUserPrompt(doc.title) }];
      return this.streamStageA({
        model: this.env.GEMINI_TEXT_MODEL,
        system: stageASystemPrompt(doc.kind),
        parts,
        ingestMode: "text",
        // A PDF is a file upload: give it the longer first-output allowance.
        firstOutputCapMs: doc.kind === "pdf" ? this.env.VIDEO_ATTEMPT_TIMEOUT_MS : this.env.TEXT_ATTEMPT_TIMEOUT_MS,
        hedgeAfterMs: doc.kind === "pdf" ? this.env.VIDEO_HEDGE_MS : this.env.TEXT_HEDGE_MS,
        cb,
        signal,
      });
    }

    const { watchUrl, meta, transcript } = input;
    const userText: Part = { text: stageAUserPrompt(meta.title) };

    // Fast path: captions as plain text finish in seconds and rarely hit 503s.
    if (transcript) {
      return this.streamStageA({
        model: this.env.GEMINI_TEXT_MODEL,
        system: stageASystemPrompt("transcript"),
        parts: [{ text: wrapTranscriptSource(meta.title, meta.author, transcript) }, userText],
        ingestMode: "transcript",
        firstOutputCapMs: this.env.TEXT_ATTEMPT_TIMEOUT_MS,
        hedgeAfterMs: this.env.TEXT_HEDGE_MS,
        cb,
        signal,
      });
    }

    // Slow path: Gemini watches the video itself.
    const model = this.env.GEMINI_VIDEO_MODEL;
    const system = stageASystemPrompt("youtube");
    const order = videoModeOrder(this.env.VIDEO_PROCESSING, meta.durationSec, this.env.LONG_VIDEO_MINUTES);
    const failures: string[] = [];
    for (const [i, mode] of order.entries()) {
      if (i > 0) cb.onStatus?.("Trying a different way to watch the video…");
      try {
        return await this.streamStageA({
          model,
          system,
          parts: [buildYouTubePart(watchUrl, mode), userText],
          ingestMode: mode,
          firstOutputCapMs: this.env.VIDEO_ATTEMPT_TIMEOUT_MS,
          hedgeAfterMs: this.env.VIDEO_HEDGE_MS,
          isVideo: true,
          cb,
          signal,
        });
      } catch (e) {
        const reason = describeGeminiError(e);
        failures.push(reason);
        console.warn(`[video] ${mode} ingestion failed for ${watchUrl}: ${reason}`);
        if (signal.aborted || !isVideoInputFailure(e)) throw toGeminiAppError(e, model);
      }
    }

    if ((meta.description?.length ?? 0) < MIN_FALLBACK_DESCRIPTION) {
      const lastReason = failures.at(-1);
      throw new AppError(
        "VIDEO_UNAVAILABLE",
        `The AI couldn't watch this video${lastReason ? ` (Gemini said: ${lastReason})` : ""}, and it has no captions or description to read instead.`,
      );
    }
    cb.onStatus?.("Reading the video's description instead…");
    const fallbackText = `Video title: ${meta.title}\nChannel: ${meta.author ?? "unknown"}\n\nCreator's description:\n<source>\n${meta.description}\n</source>`;
    return this.streamStageA({
      model: this.env.GEMINI_TEXT_MODEL,
      system: stageASystemPrompt("fallback"),
      parts: [{ text: fallbackText }, userText],
      ingestMode: "fallback",
      firstOutputCapMs: this.env.TEXT_ATTEMPT_TIMEOUT_MS,
        hedgeAfterMs: this.env.TEXT_HEDGE_MS,
      cb,
      signal,
    });
  }

  /**
   * Stream Stage A with overlapping attempts instead of a queue.
   *
   * - The first model starts at once. If it is busy, the next starts
   *   immediately; if it is merely quiet for `hedgeAfterMs`, the next starts
   *   alongside it. Whichever writes first wins and the rest are cancelled.
   * - If the winner breaks off or goes silent, the remaining models are still tried and the
   *   summary on screen is rewritten.
   * - After the whole chain has been busy, it gets two more passes with growing pauses.
   */
  private async streamStageA(opts: {
    model: string;
    system: string;
    parts: Part[];
    ingestMode: UnderstandResult["ingestMode"];
    firstOutputCapMs: number;
    hedgeAfterMs: number;
    isVideo?: boolean;
    cb: UnderstandCallbacks;
    signal: AbortSignal;
  }): Promise<UnderstandResult> {
    const { cb, signal } = opts;
    const ai = getGemini();
    const contents: Content[] = [{ role: "user", parts: opts.parts }];
    const chain = modelChain(opts.model, this.env.GEMINI_FALLBACK_MODELS);
    const queue = [...chain, ...chain, ...chain];
    const live = new Map<number, AbortController>();
    /** Attempt currently allowed to write to the page. */
    let writer: number | null = null;

    const run = async (id: number, model: string, control: AbortController, tuned: boolean, withSchema: boolean) => {
      let text = "";
      let last: GenerateContentResponse | undefined;
      let subjectSent = false;
      let pitchLen = 0;
      const giveUp = () => control.abort(new AttemptTimeoutError(model));
      let quiet = setTimeout(giveUp, opts.firstOutputCapMs);
      try {
        const stream = await ai.models.generateContentStream({
          model,
          contents,
          config: {
            systemInstruction: withSchema ? opts.system : `${opts.system}\n\n${SCHEMA_IN_PROMPT}`,
            responseMimeType: "application/json",
            ...(withSchema ? { responseJsonSchema: STAGE_A_JSON_SCHEMA } : {}),
            temperature: 0.4,
            abortSignal: AbortSignal.any([signal, control.signal, AbortSignal.timeout(this.env.GEMINI_CALL_TIMEOUT_MS)]),
            ...(tuned && opts.isVideo ? { mediaResolution: MEDIA_RESOLUTION[this.env.VIDEO_MEDIA_RESOLUTION] } : {}),
            ...(tuned ? { thinkingConfig: { thinkingLevel: THINKING_LEVEL[this.env.GEMINI_THINKING_LEVEL] } } : {}),
          },
        });
        for await (const chunk of stream) {
          last = chunk;
          const piece = responseText(chunk);
          if (!piece) continue;
          // A model can also go silent halfway through an answer.
          clearTimeout(quiet);
          quiet = setTimeout(giveUp, this.env.STREAM_STALL_MS);
          if (writer === null) {
            writer = id;
            for (const [other, c] of live) if (other !== id) c.abort(new AttemptCancelledError());
          }
          if (writer !== id) throw new AttemptCancelledError();
          text += piece;
          const partial = readPartialStageA(text);
          if (partial.subject && !subjectSent) {
            subjectSent = true;
            cb.onSubject?.(partial.subject);
          }
          if (partial.pitch && partial.pitch.length - pitchLen >= 24) {
            pitchLen = partial.pitch.length;
            cb.onPitch?.(partial.pitch);
          }
        }
        const output = parseStageA(text);
        if (!subjectSent) cb.onSubject?.(output.subject);
        cb.onPitch?.(output.pitch);
        return { output, ingestMode: opts.ingestMode, modelId: model, usage: usageOf(last) };
      } catch (e) {
        if (control.signal.aborted && !signal.aborted) throw control.signal.reason;
        throw e;
      } finally {
        clearTimeout(quiet);
      }
    };

    // If a model rejects the speed settings or the output schema, go again without them.
    const runAdaptive = async (id: number, model: string, control: AbortController) => {
      try {
        return await run(id, model, control, true, true);
      } catch (e) {
        if (apiStatus(e) !== 400) throw e;
        const reason = describeGeminiError(e);
        const schema = /schema|too many states|constraint/i.test(reason);
        if (!schema && !/thinking|resolution/i.test(reason)) throw e;
        console.warn(`[gemini] ${model} rejected ${schema ? "the schema" : "speed settings"}: ${reason}`);
        return run(id, model, control, schema, !schema);
      }
    };

    return new Promise<UnderstandResult>((resolve, reject) => {
      let settled = false;
      let nextId = 0;
      let hedge: ReturnType<typeof setTimeout> | undefined;
      let pause: ReturnType<typeof setTimeout> | undefined;
      let lastError: unknown;

      const finish = (act: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(hedge);
        clearTimeout(pause);
        signal.removeEventListener("abort", onAbort);
        for (const c of live.values()) c.abort(new AttemptCancelledError());
        act();
      };
      const onAbort = () => finish(() => reject(signal.reason));

      const launch = () => {
        const model = queue[nextId];
        if (settled || model === undefined) return;
        const id = nextId++;
        const control = new AbortController();
        live.set(id, control);
        clearTimeout(hedge);
        hedge = setTimeout(() => {
          const next = queue[nextId];
          if (writer !== null || !next || nextId >= chain.length) return;
          cb.onStatus?.(`${modelLabel(model)} is taking a while, so ${modelLabel(next)} is starting too…`);
          launch();
        }, opts.hedgeAfterMs);

        runAdaptive(id, model, control).then(
          (result) => finish(() => resolve(result)),
          (e: unknown) => {
            live.delete(id);
            if (writer === id) writer = null;
            if (settled || e instanceof AttemptCancelledError) return;
            lastError = e;
            const broken = e instanceof AppError && e.code === "AI_INVALID_OUTPUT";
            if (!broken && !isOverloadError(e)) return finish(() => reject(e));
            console.warn(`[gemini] ${model} attempt failed: ${describeGeminiError(e)}`);
            if (live.size > 0) return; // another attempt is already running
            const next = queue[nextId];
            if (!next) return finish(() => reject(lastError));
            cb.onStatus?.(`${modelLabel(model)} is busy. Switching to ${modelLabel(next)}…`);
            if (nextId < chain.length) launch();
            else pause = setTimeout(launch, nextId % chain.length === 0 ? (nextId / chain.length) * 2_500 : 0);
          },
        );
      };

      if (signal.aborted) return onAbort();
      signal.addEventListener("abort", onAbort, { once: true });
      launch();
    }).catch((e: unknown) => {
      // Keep raw 4xx errors: the video path inspects them to choose a fallback.
      if (isOverloadError(e) || signal.aborted) throw toGeminiAppError(e, opts.model);
      throw e;
    });
  }

  /** Retry a non-streaming call on 429/5xx, then try the fallback model once. */
  private withFallback<T>(primary: string, signal: AbortSignal, call: (model: string) => Promise<T>): Promise<T> {
    return runWithModelFallback(
      primary,
      this.env.GEMINI_FALLBACK_MODELS,
      (m) => geminiRetry(() => call(m), signal),
      () => !signal.aborted,
    );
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

/** Raised when a model produces no output within its first-output cap. */
export class AttemptTimeoutError extends Error {
  readonly status = 504;
  constructor(readonly model: string) {
    super(`${model} did not start responding in time`);
    this.name = "AttemptTimeoutError";
  }
}

/** An attempt stopped because another one won. Never shown to the user. */
class AttemptCancelledError extends Error {
  constructor() {
    super("another attempt won");
    this.name = "AttemptCancelledError";
  }
}

/** Primary model followed by de-duplicated fallbacks. */
export function modelChain(primary: string, fallbacks: readonly string[]): string[] {
  return [primary, ...fallbacks.filter((m, i) => m && m !== primary && fallbacks.indexOf(m) === i)];
}

/** "gemini-3.5-flash-lite" → "Gemini 3.5 Flash-Lite", for status messages. */
export function modelLabel(model: string): string {
  return model
    .replace(/^models\//, "")
    .split("-")
    .map((w) => (/^\d/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ")
    .replace(/Flash Lite/i, "Flash-Lite");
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
