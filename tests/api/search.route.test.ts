import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/search/route";
import * as historyRoute from "@/app/api/history/route";
import { setRepositoriesForTests } from "@/db/client";
import type { Repositories } from "@/db/repository";
import { resetEnvCache } from "@/lib/env";
import { MemoryRateLimiter, setRateLimiterForTests } from "@/lib/rate-limit";
import { deepSearch } from "@/lib/search";
import { buildSearchQuery } from "@/lib/search/google-links";
import type { SearchProvider } from "@/lib/search/provider";
import { memoryRepos } from "../db";
import { reportFixture } from "../fixtures";
import { jsonRequest } from "./helpers";

let repos: Repositories;

beforeEach(async () => {
  repos = await memoryRepos();
  setRepositoriesForTests(repos);
  setRateLimiterForTests(new MemoryRateLimiter({ analyze: { limit: 100, windowMs: 60_000 }, search: { limit: 100, windowMs: 60_000 } }));
  process.env.SEARCH_PROVIDER = "none";
  delete process.env.GEMINI_API_KEY;
  resetEnvCache();
});

afterEach(() => {
  setRepositoriesForTests(undefined);
  setRateLimiterForTests(undefined);
  delete process.env.SEARCH_PROVIDER;
});

describe("POST /api/search", () => {
  it("works with zero API keys by returning Google fallback links", async () => {
    const res = await POST(jsonRequest("/api/search", { query: "what is a transformer", context: "AI" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.provider).toBe("links");
    expect(body.answer).toBeNull();
    expect(body.googleUrl).toBe("https://www.google.com/search?q=what%20is%20a%20transformer");
    expect(body.relatedLinks.map((l: { label: string }) => l.label)).toContain("Google Scholar");
  });

  it("validates input", async () => {
    const res = await POST(jsonRequest("/api/search", { query: "a" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_INPUT");
    expect((await POST(jsonRequest("/api/search", { query: "x".repeat(201) }))).status).toBe(400);
  });

  it("rate-limits per IP with a Retry-After header", async () => {
    setRateLimiterForTests(new MemoryRateLimiter({ analyze: { limit: 1, windowMs: 60_000 }, search: { limit: 1, windowMs: 60_000 } }));
    expect((await POST(jsonRequest("/api/search", { query: "first query" }))).status).toBe(200);
    const res = await POST(jsonRequest("/api/search", { query: "second query" }));
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await res.json()).error.code).toBe("RATE_LIMITED");
  });

  it("keeps rate-limit buckets separate per IP", async () => {
    setRateLimiterForTests(new MemoryRateLimiter({ analyze: { limit: 1, windowMs: 60_000 }, search: { limit: 1, windowMs: 60_000 } }));
    await POST(jsonRequest("/api/search", { query: "first query" }, { "x-forwarded-for": "198.51.100.1" }));
    expect((await POST(jsonRequest("/api/search", { query: "first query" }, { "x-forwarded-for": "198.51.100.2" }))).status).toBe(200);
  });
});

describe("deepSearch service", () => {
  const signal = new AbortController().signal;

  it("caches provider results", async () => {
    const provider: SearchProvider = {
      id: "tavily",
      search: vi.fn(async () => ({
        answer: "Transformers read whole sentences at once.",
        sources: [{ title: "Explainer", url: "https://example.com/t", domain: "example.com", snippet: "s" }],
      })),
    };
    const first = await deepSearch({ query: "transformer", signal }, { cache: repos.searchCache, provider });
    const second = await deepSearch({ query: "Transformer", signal }, { cache: repos.searchCache, provider });
    expect(first).toMatchObject({ provider: "tavily", cached: false });
    expect(second).toMatchObject({ cached: true, answer: first.answer });
    expect(provider.search).toHaveBeenCalledTimes(1);
  });

  it("falls back to links when the provider is down", async () => {
    const provider: SearchProvider = {
      id: "serper",
      search: vi.fn(async () => {
        throw new Error("503");
      }),
    };
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const r = await deepSearch({ query: "quantum computing", signal }, { cache: repos.searchCache, provider });
    expect(r.provider).toBe("links");
    expect(r.googleUrl).toContain("quantum%20computing");
    expect(provider.search).toHaveBeenCalledTimes(2); // one retry
  });

  it("only appends context to short queries that lack it", () => {
    expect(buildSearchQuery("RLHF", "AI alignment")).toBe("RLHF AI alignment");
    expect(buildSearchQuery("how does RLHF work in practice", "AI alignment")).toBe("how does RLHF work in practice");
    expect(buildSearchQuery("AI alignment basics", "AI alignment")).toBe("AI alignment basics");
  });
});

describe("/api/history", () => {
  it("returns an empty list for a browser without a history cookie", async () => {
    const res = await historyRoute.GET(new Request("http://localhost/api/history"));
    expect(await res.json()).toEqual({ items: [], nextCursor: null });
  });

  it("records a shared-link view and lists it for that browser only", async () => {
    await repos.reports.claim({
      newId: "shared00001",
      urlHash: "h",
      normalizedUrl: "https://example.com/a",
      originalUrl: "https://example.com/a",
      sourceKind: "web",
      title: "Shared",
      modelId: "m",
      schemaVersion: 1,
      now: 1,
    });
    await repos.reports.complete({
      id: "shared00001",
      report: reportFixture,
      sourceKind: "web",
      title: "Shared",
      author: null,
      thumbnailUrl: null,
      durationSec: null,
      ingestMode: "text",
      modelId: "m",
      tokensIn: 1,
      tokensOut: 1,
      now: 2,
    });
    const post = await historyRoute.POST(jsonRequest("/api/history", { reportId: "shared00001" }));
    expect(post.status).toBe(200);
    const cookie = post.headers.get("set-cookie")!.split(";")[0]!;

    const mine = await historyRoute.GET(new Request("http://localhost/api/history", { headers: { cookie } }));
    expect((await mine.json()).items.map((i: { reportId: string }) => i.reportId)).toEqual(["shared00001"]);

    const other = await historyRoute.GET(
      new Request("http://localhost/api/history", { headers: { cookie: "uli_anon=00000000-0000-4000-8000-000000000000" } }),
    );
    expect((await other.json()).items).toEqual([]);
  });

  it("404s for unknown reports and validates query params", async () => {
    expect((await historyRoute.POST(jsonRequest("/api/history", { reportId: "missing0001" }))).status).toBe(404);
    expect((await historyRoute.GET(new Request("http://localhost/api/history?limit=999"))).status).toBe(400);
  });
});
