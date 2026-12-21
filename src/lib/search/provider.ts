import type { SourceCard } from "@/lib/schemas/search";

export interface SearchRequestInput {
  query: string;
  context?: string;
  signal: AbortSignal;
}

export interface ProviderResult {
  answer: string | null;
  sources: SourceCard[];
}

/** One web-search backend. Implementations must never throw raw vendor errors. */
export interface SearchProvider {
  readonly id: "gemini" | "serper" | "tavily" | "brave";
  search(input: SearchRequestInput): Promise<ProviderResult>;
}

export function toSourceCard(title: string | undefined, url: string | undefined, snippet?: string | null): SourceCard | null {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  let domain = "";
  try {
    domain = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
  return {
    title: (title ?? "").trim() || domain,
    url,
    domain,
    snippet: snippet?.trim() ? snippet.trim().slice(0, 300) : null,
  };
}

export function compact<T>(items: (T | null)[]): T[] {
  return items.filter((x): x is T => x !== null);
}

export function snippetsForSynthesis(sources: SourceCard[]): string {
  return sources
    .slice(0, 6)
    .map((s, i) => `[${i + 1}] ${s.title} (${s.domain}): ${s.snippet ?? ""}`)
    .join("\n");
}
