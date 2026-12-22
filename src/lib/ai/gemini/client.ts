import "server-only";
import { GoogleGenAI, type GenerateContentResponse } from "@google/genai";
import { getEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { withRetry } from "@/lib/retry";
import type { SourceRef } from "@/lib/schemas/report";

let client: GoogleGenAI | undefined;

export function getGemini(): GoogleGenAI {
  const key = getEnv().GEMINI_API_KEY;
  if (!key) {
    throw new AppError("AI_NOT_CONFIGURED", "The AI engine isn't configured. Set GEMINI_API_KEY on the server.");
  }
  client ??= new GoogleGenAI({ apiKey: key });
  return client;
}

export function isGeminiConfigured(): boolean {
  return Boolean(getEnv().GEMINI_API_KEY);
}

const STATUS_NAMES: Record<string, number> = {
  INVALID_ARGUMENT: 400,
  FAILED_PRECONDITION: 400,
  UNAUTHENTICATED: 401,
  PERMISSION_DENIED: 403,
  NOT_FOUND: 404,
  RESOURCE_EXHAUSTED: 429,
  INTERNAL: 500,
  UNAVAILABLE: 503,
  DEADLINE_EXCEEDED: 504,
};

/**
 * HTTP status of a Gemini failure, or null.
 *
 * An error raised before the stream opens carries a numeric `status`. One that
 * arrives as the first event *inside* the stream does not: the SDK throws
 * `got status: UNAVAILABLE. {"error":{"code":503,...}}`, so read the body too.
 */
export function apiStatus(e: unknown): number | null {
  if (typeof e !== "object" || e === null) return null;
  const status = (e as { status?: unknown }).status;
  if (typeof status === "number" && status >= 400) return status;
  if (typeof status === "string" && STATUS_NAMES[status]) return STATUS_NAMES[status];
  if (!(e instanceof Error) || e instanceof AppError) return null;
  const code = /\\?"code\\?"\s*:\s*(\d{3})/.exec(e.message)?.[1];
  if (code) return Number(code);
  const name = /got status:\s*(\d{3}|[A-Z_]+)/.exec(e.message)?.[1];
  if (!name) return null;
  return /^\d+$/.test(name) ? Number(name) : (STATUS_NAMES[name] ?? null);
}

export function isRetryableGeminiError(e: unknown): boolean {
  if (e instanceof AppError) return e.retryable && e.code !== "RATE_LIMITED";
  const status = apiStatus(e);
  return status === null || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

/** Map SDK errors onto user-safe AppErrors. */
export function toGeminiAppError(e: unknown, modelId: string): AppError {
  if (e instanceof AppError) return e;
  if (e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError")) {
    return new AppError("UPSTREAM_TIMEOUT", "The AI took too long to respond. Please try again.", { cause: e });
  }
  const status = apiStatus(e);
  switch (status) {
    case 400:
      return new AppError("AI_FAILED", "The AI couldn't process this source.", { cause: e });
    case 401:
    case 403:
      return new AppError("AI_NOT_CONFIGURED", "The AI key was rejected. Check GEMINI_API_KEY.", { cause: e });
    case 404:
      return new AppError("AI_NOT_CONFIGURED", `AI model "${modelId}" wasn't found. Check the model env vars.`, {
        cause: e,
      });
    case 429:
      return new AppError("AI_FAILED", "The AI service is busy right now. Please try again in a minute.", {
        cause: e,
        retryAfterSec: 60,
      });
    case 500:
    case 502:
    case 503:
    case 504:
      return new AppError("AI_FAILED", "Gemini is overloaded right now. Please try again in a minute.", {
        cause: e,
        retryAfterSec: 30,
      });
    default:
      return new AppError("AI_FAILED", "The AI service had a problem. Please try again.", { cause: e });
  }
}

/** Temporary capacity problems worth retrying and then routing to another model. */
export function isOverloadError(e: unknown): boolean {
  const status = apiStatus(e);
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

/**
 * Run with the primary model; if it is still overloaded after its own retries,
 * run once more with the fallback model. `canFallback` lets streaming callers
 * refuse once output has already reached the user.
 */
export async function runWithModelFallback<T>(
  primary: string,
  fallbacks: readonly string[] | string | undefined,
  run: (model: string) => Promise<T>,
  canFallback: () => boolean = () => true,
): Promise<T> {
  const list = typeof fallbacks === "string" ? [fallbacks] : (fallbacks ?? []);
  const chain = [primary, ...list.filter((m, i) => m && m !== primary && list.indexOf(m) === i)];
  let lastError: unknown;
  for (const [i, model] of chain.entries()) {
    try {
      return await run(model);
    } catch (e) {
      lastError = e;
      const next = chain[i + 1];
      if (!next || !isOverloadError(e) || !canFallback()) throw e;
      console.warn(`[gemini] ${model} overloaded (${apiStatus(e)}); trying ${next}`);
    }
  }
  throw lastError;
}

/** Retry wrapper tuned for Gemini calls: short backoff, retries only transient errors. */
export function geminiRetry<T>(fn: () => Promise<T>, signal: AbortSignal, attempts = 3): Promise<T> {
  return withRetry(fn, { attempts, baseDelayMs: 1_000, maxDelayMs: 4_000, signal, shouldRetry: isRetryableGeminiError });
}

/** Concatenate visible answer text, skipping thought parts and tool-call parts. */
export function responseText(res: GenerateContentResponse): string {
  const parts = res.candidates?.[0]?.content?.parts ?? [];
  return parts
    .filter((p) => typeof p.text === "string" && !p.thought)
    .map((p) => p.text)
    .join("");
}

export interface Usage {
  tokensIn: number;
  tokensOut: number;
}

export function usageOf(res: GenerateContentResponse | undefined): Usage {
  return {
    tokensIn: res?.usageMetadata?.promptTokenCount ?? 0,
    tokensOut: res?.usageMetadata?.candidatesTokenCount ?? 0,
  };
}

export function addUsage(a: Usage, b: Usage): Usage {
  return { tokensIn: a.tokensIn + b.tokensIn, tokensOut: a.tokensOut + b.tokensOut };
}

function domainOf(uri: string, title: string | undefined): string {
  if (title && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(title.trim())) return title.trim().toLowerCase();
  try {
    return new URL(uri).hostname.replace(/^www\./, "");
  } catch {
    return "source";
  }
}

/**
 * Source cards come only from grounding metadata so the model can never
 * invent a link.
 */
export function groundingSources(res: GenerateContentResponse | undefined, max = 10): SourceRef[] {
  const chunks = res?.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const seen = new Set<string>();
  const out: SourceRef[] = [];
  for (const chunk of chunks) {
    const uri = chunk.web?.uri;
    if (!uri || !/^https?:\/\//.test(uri) || seen.has(uri)) continue;
    seen.add(uri);
    const domain = domainOf(uri, chunk.web?.title);
    out.push({ title: chunk.web?.title?.trim() || domain, url: uri, domain });
    if (out.length >= max) break;
  }
  return out;
}
