import { z } from "zod";
import type { AIProvider } from "@/lib/ai/provider";
import { AppError } from "@/lib/errors";
import {
  compact,
  snippetsForSynthesis,
  toSourceCard,
  type ProviderResult,
  type SearchProvider,
  type SearchRequestInput,
} from "./provider";

async function postJson(url: string, init: RequestInit & { signal: AbortSignal }): Promise<unknown> {
  const res = await fetch(url, { ...init, signal: AbortSignal.any([init.signal, AbortSignal.timeout(10_000)]) }).catch(
    (e: unknown) => {
      throw new AppError("SEARCH_FAILED", "The search service couldn't be reached.", { cause: e });
    },
  );
  if (res.status === 429) throw new AppError("SEARCH_FAILED", "The search service is rate-limiting us.");
  if (!res.ok) throw new AppError("SEARCH_FAILED", `The search service returned an error (${res.status}).`);
  return res.json();
}

/** Optional AI synthesis over plain search snippets. Never fails the search. */
async function maybeSynthesize(ai: AIProvider | null, input: SearchRequestInput, result: ProviderResult): Promise<ProviderResult> {
  if (!ai || result.answer || result.sources.length === 0) return result;
  try {
    const answer = await ai.synthesize(input.query, snippetsForSynthesis(result.sources), input.signal);
    return { ...result, answer: answer || null };
  } catch {
    return result;
  }
}

export class GeminiSearchProvider implements SearchProvider {
  readonly id = "gemini" as const;
  constructor(private readonly ai: AIProvider) {}
  async search(input: SearchRequestInput): Promise<ProviderResult> {
    const r = await this.ai.answer(input.query, input.context, input.signal);
    return {
      answer: r.output || null,
      sources: r.sources.map((src) => ({ title: src.title, url: src.url, domain: src.domain, snippet: null })),
    };
  }
}

const SerperSchema = z.object({
  answerBox: z.object({ answer: z.string().optional(), snippet: z.string().optional() }).optional(),
  knowledgeGraph: z.object({ description: z.string().optional() }).optional(),
  organic: z.array(z.object({ title: z.string().optional(), link: z.string().optional(), snippet: z.string().optional() })).default([]),
});

export class SerperProvider implements SearchProvider {
  readonly id = "serper" as const;
  constructor(private readonly apiKey: string, private readonly ai: AIProvider | null) {}
  async search(input: SearchRequestInput): Promise<ProviderResult> {
    const raw = await postJson("https://google.serper.dev/search", {
      method: "POST",
      signal: input.signal,
      headers: { "content-type": "application/json", "x-api-key": this.apiKey },
      body: JSON.stringify({ q: input.query, num: 8 }),
    });
    const data = SerperSchema.safeParse(raw);
    if (!data.success) throw new AppError("SEARCH_FAILED", "The search service returned an unexpected response.");
    const sources = compact(data.data.organic.map((o) => toSourceCard(o.title, o.link, o.snippet))).slice(0, 8);
    const answer = data.data.answerBox?.answer ?? data.data.answerBox?.snippet ?? data.data.knowledgeGraph?.description ?? null;
    return maybeSynthesize(this.ai, input, { answer, sources });
  }
}

const TavilySchema = z.object({
  answer: z.string().nullable().optional(),
  results: z.array(z.object({ title: z.string().optional(), url: z.string().optional(), content: z.string().optional() })).default([]),
});

export class TavilyProvider implements SearchProvider {
  readonly id = "tavily" as const;
  constructor(private readonly apiKey: string) {}
  async search(input: SearchRequestInput): Promise<ProviderResult> {
    const raw = await postJson("https://api.tavily.com/search", {
      method: "POST",
      signal: input.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({ query: input.query, include_answer: "basic", max_results: 8, search_depth: "basic" }),
    });
    const data = TavilySchema.safeParse(raw);
    if (!data.success) throw new AppError("SEARCH_FAILED", "The search service returned an unexpected response.");
    return {
      answer: data.data.answer ?? null,
      sources: compact(data.data.results.map((r) => toSourceCard(r.title, r.url, r.content))).slice(0, 8),
    };
  }
}

const BraveSchema = z.object({
  web: z
    .object({
      results: z.array(z.object({ title: z.string().optional(), url: z.string().optional(), description: z.string().optional() })).default([]),
    })
    .optional(),
});

const stripTags = (s: string | undefined) => s?.replace(/<[^>]+>/g, "");

export class BraveProvider implements SearchProvider {
  readonly id = "brave" as const;
  constructor(private readonly apiKey: string, private readonly ai: AIProvider | null) {}
  async search(input: SearchRequestInput): Promise<ProviderResult> {
    const url = `https://api.search.brave.com/res/v1/web/search?count=8&q=${encodeURIComponent(input.query)}`;
    const raw = await postJson(url, {
      method: "GET",
      signal: input.signal,
      headers: { accept: "application/json", "x-subscription-token": this.apiKey },
    });
    const data = BraveSchema.safeParse(raw);
    if (!data.success) throw new AppError("SEARCH_FAILED", "The search service returned an unexpected response.");
    const sources = compact(
      (data.data.web?.results ?? []).map((r) => toSourceCard(stripTags(r.title), r.url, stripTags(r.description))),
    ).slice(0, 8);
    return maybeSynthesize(this.ai, input, { answer: null, sources });
  }
}
