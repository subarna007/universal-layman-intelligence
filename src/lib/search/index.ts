import "server-only";
import type { SearchCacheRepository } from "@/db/repository";
import { isGeminiConfigured } from "@/lib/ai/gemini/client";
import { getAIProvider } from "@/lib/ai/gemini/provider";
import type { AIProvider } from "@/lib/ai/provider";
import { getEnv, type ServerEnv } from "@/lib/env";
import { sha256Hex } from "@/lib/ingest/normalize";
import { withRetry } from "@/lib/retry";
import type { DeepSearchResult } from "@/lib/schemas/search";
import { buildSearchQuery, googleSearchUrl, relatedLinks } from "./google-links";
import type { SearchProvider } from "./provider";
import { BraveProvider, GeminiSearchProvider, SerperProvider, TavilyProvider } from "./providers";

export const SEARCH_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/** Resolve the configured provider, or null when only Google links are available. */
export function resolveSearchProvider(env: ServerEnv, ai: AIProvider | null): SearchProvider | null {
  switch (env.SEARCH_PROVIDER) {
    case "gemini":
      return ai ? new GeminiSearchProvider(ai) : null;
    case "serper":
      return env.SERPER_API_KEY ? new SerperProvider(env.SERPER_API_KEY, ai) : null;
    case "tavily":
      return env.TAVILY_API_KEY ? new TavilyProvider(env.TAVILY_API_KEY) : null;
    case "brave":
      return env.BRAVE_API_KEY ? new BraveProvider(env.BRAVE_API_KEY, ai) : null;
    case "none":
      return null;
  }
}

export interface DeepSearchDeps {
  cache: SearchCacheRepository;
  provider?: SearchProvider | null;
  now?: () => number;
}

export async function deepSearch(
  input: { query: string; context?: string; signal: AbortSignal },
  deps: DeepSearchDeps,
): Promise<DeepSearchResult> {
  const now = deps.now ?? Date.now;
  const env = getEnv();
  const provider =
    deps.provider !== undefined ? deps.provider : resolveSearchProvider(env, isGeminiConfigured() ? getAIProvider() : null);
  const effectiveQuery = buildSearchQuery(input.query, input.context);
  const base = {
    query: effectiveQuery,
    googleUrl: googleSearchUrl(effectiveQuery),
    relatedLinks: relatedLinks(effectiveQuery),
  };
  const linksOnly: DeepSearchResult = { ...base, answer: null, sources: [], provider: "links", cached: false };
  if (!provider) return linksOnly;

  const key = sha256Hex(`${provider.id}|${input.query.toLowerCase()}|${(input.context ?? "").toLowerCase()}`);
  const hit = await deps.cache.get(key, now()).catch(() => null);
  if (hit) return { ...hit, cached: true };

  try {
    const r = await withRetry(() => provider.search({ query: input.query, context: input.context, signal: input.signal }), {
      attempts: 2,
      baseDelayMs: 500,
      signal: input.signal,
    });
    const result: DeepSearchResult = { ...base, answer: r.answer, sources: r.sources, provider: provider.id, cached: false };
    if (r.answer || r.sources.length > 0) {
      await deps.cache.set(key, provider.id, input.query, result, now(), SEARCH_CACHE_TTL_MS).catch(() => undefined);
    }
    return result;
  } catch (e) {
    if (input.signal.aborted) throw e;
    // A search outage should never leave the user empty-handed.
    console.warn("[search] provider failed, falling back to links:", e instanceof Error ? e.message : e);
    return linksOnly;
  }
}
