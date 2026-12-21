import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as route from "@/app/api/analyze/route";
import { setRepositoriesForTests } from "@/db/client";
import type { Repositories } from "@/db/repository";
import { setAIProviderForTests } from "@/lib/ai/gemini/provider";
import { AppError } from "@/lib/errors";
import { normalizeUrl } from "@/lib/ingest/normalize";
import { MemoryRateLimiter, setRateLimiterForTests } from "@/lib/rate-limit";
import type { StreamEvent } from "@/lib/sse";
import { memoryRepos } from "../db";
import { fakeAI } from "../fixtures";
import { jsonRequest, oembedFetch, readSse } from "./helpers";

const VIDEO = "https://youtu.be/dQw4w9WgXcQ?si=share";
const types = (events: StreamEvent[]) => events.map((e) => (e.type === "section" ? `${e.type}:${e.data.key}` : e.type));
const errorOf = (events: StreamEvent[]) => events.find((e) => e.type === "error")?.data as { code: string } | undefined;

let repos: Repositories;

beforeEach(async () => {
  repos = await memoryRepos();
  setRepositoriesForTests(repos);
  setRateLimiterForTests(new MemoryRateLimiter({ analyze: { limit: 100, windowMs: 60_000 }, search: { limit: 100, windowMs: 60_000 } }));
  vi.stubGlobal("fetch", vi.fn(oembedFetch()));
  process.env.GEMINI_API_KEY = "test-key";
});

afterEach(() => {
  setRepositoriesForTests(undefined);
  setAIProviderForTests(undefined);
  setRateLimiterForTests(undefined);
  vi.useRealTimers();
});

describe("POST /api/analyze — input validation", () => {
  it("declares a 300s max duration", () => {
    expect(route.maxDuration).toBe(300);
  });

  it("rejects non-JSON bodies with 400", async () => {
    const res = await route.POST(new Request("http://localhost/api/analyze", { method: "POST", body: "url=x" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_INPUT");
  });

  it("rejects malformed JSON and missing url with 400", async () => {
    expect((await route.POST(jsonRequest("/api/analyze", "{not json"))).status).toBe(400);
    const res = await route.POST(jsonRequest("/api/analyze", { forceRefresh: true }));
    expect(res.status).toBe(400);
  });

  it("streams a typed error for blocked URLs without touching the AI", async () => {
    const { ai } = fakeAI({ understand: vi.fn() });
    setAIProviderForTests(ai);
    const res = await route.POST(jsonRequest("/api/analyze", { url: "ftp://example.com/file" }));
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const { events } = await readSse(res);
    expect(errorOf(events)?.code).toBe("BLOCKED_URL");
    expect(ai.understand).not.toHaveBeenCalled();
  });
});

describe("POST /api/analyze — YouTube happy path and cache", () => {
  it("streams every section in order, persists the report and records history", async () => {
    const { ai, calls } = fakeAI();
    setAIProviderForTests(ai);
    const res = await route.POST(jsonRequest("/api/analyze", { url: VIDEO }));
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toMatch(/uli_anon=[0-9a-f-]{36}; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax/);

    const { events, raw } = await readSse(res);
    expect(raw.startsWith(": stream-open")).toBe(true);
    const seq = types(events);
    expect(seq[0]).toBe("status");
    expect(seq).toContain("meta");
    expect(seq.indexOf("partial")).toBeLessThan(seq.indexOf("section:tldr"));
    expect(seq.filter((s) => s.startsWith("section:"))).toEqual([
      "section:tldr",
      "section:breakdown",
      "section:audio",
      "section:graph",
      "section:jargon",
    ]);
    expect(seq.at(-1)).toBe("done");

    const meta = events.find((e) => e.type === "meta")!.data as { reportId: string; videoId: string; cached: boolean; title: string };
    expect(meta).toMatchObject({ videoId: "dQw4w9WgXcQ", cached: false, title: "How AI Reasoning Works" });

    // One AI call produces the whole report.
    expect(calls.understand).toBe(1);

    const row = await repos.reports.getById(meta.reportId);
    expect(row?.status).toBe("complete");
    expect(row?.report?.graph?.nodes[0]?.id).toBe("ai-reasoning");
    expect(row?.report?.audio?.script).toContain("chain of thought");
    expect(row?.report?.breakdown.sections[0]?.timestamp?.label).toBe("00:12");
    expect(row?.tokensIn).toBe(100);

    const anon = /uli_anon=([^;]+)/.exec(res.headers.get("set-cookie")!)![1]!;
    expect((await repos.reports.listHistory(anon, { limit: 10 })).items).toHaveLength(1);
  });

  it("replays a cached report instantly without AI cost or rate-limit usage", async () => {
    const first = fakeAI();
    setAIProviderForTests(first.ai);
    await readSse(await route.POST(jsonRequest("/api/analyze", { url: VIDEO })));

    const understand = vi.fn();
    setAIProviderForTests(fakeAI({ understand }).ai);
    setRateLimiterForTests(new MemoryRateLimiter({ analyze: { limit: 0, windowMs: 60_000 }, search: { limit: 0, windowMs: 1 } }));
    const res = await route.POST(jsonRequest("/api/analyze", { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30" }));
    const { events } = await readSse(res);
    expect(understand).not.toHaveBeenCalled();
    const meta = events.find((e) => e.type === "meta")!.data as { cached: boolean; startSec: number };
    expect(meta.cached).toBe(true);
    expect(meta.startSec).toBe(30);
    expect(events.at(-1)).toMatchObject({ type: "done", data: { cached: true } });
  });

  it("forceRefresh regenerates and keeps the same report id", async () => {
    setAIProviderForTests(fakeAI().ai);
    const a = await readSse(await route.POST(jsonRequest("/api/analyze", { url: VIDEO })));
    const idA = (a.events.find((e) => e.type === "meta")!.data as { reportId: string }).reportId;
    const understand = vi.fn(fakeAI().ai.understand);
    setAIProviderForTests(fakeAI({ understand }).ai);
    const b = await readSse(await route.POST(jsonRequest("/api/analyze", { url: VIDEO, forceRefresh: true })));
    expect(understand).toHaveBeenCalledOnce();
    expect((b.events.find((e) => e.type === "meta")!.data as { reportId: string }).reportId).toBe(idA);
  });
});

describe("POST /api/analyze — failures", () => {
  it("reports private videos clearly and creates no row", async () => {
    vi.stubGlobal("fetch", vi.fn(oembedFetch({ status: 401 })));
    setAIProviderForTests(fakeAI().ai);
    const { events } = await readSse(await route.POST(jsonRequest("/api/analyze", { url: VIDEO })));
    expect(errorOf(events)?.code).toBe("VIDEO_UNAVAILABLE");
    expect(await repos.reports.getByHash(normalizeUrl(VIDEO).hash)).toBeNull();
  });

  it("rate-limits fresh generations per IP", async () => {
    setAIProviderForTests(fakeAI().ai);
    setRateLimiterForTests(new MemoryRateLimiter({ analyze: { limit: 1, windowMs: 60_000 }, search: { limit: 1, windowMs: 60_000 } }));
    await readSse(await route.POST(jsonRequest("/api/analyze", { url: VIDEO })));
    const { events } = await readSse(await route.POST(jsonRequest("/api/analyze", { url: "https://youtu.be/aaaaaaaaaaa" })));
    expect(errorOf(events)).toMatchObject({ code: "RATE_LIMITED", retryable: true });
  });

  it("marks the row failed when Stage A fails, so the URL can be retried", async () => {
    setAIProviderForTests(
      fakeAI({
        understand: async () => {
          throw new AppError("AI_FAILED", "The AI service had a problem.");
        },
      }).ai,
    );
    const { events } = await readSse(await route.POST(jsonRequest("/api/analyze", { url: VIDEO })));
    expect(errorOf(events)?.code).toBe("AI_FAILED");
    const id = (events.find((e) => e.type === "meta")!.data as { reportId: string }).reportId;
    expect((await repos.reports.getById(id))?.status).toBe("failed");

    setAIProviderForTests(fakeAI().ai);
    const retry = await readSse(await route.POST(jsonRequest("/api/analyze", { url: VIDEO })));
    expect(retry.events.at(-1)?.type).toBe("done");
  });

  it("still completes the report when the graph and audio are unusable", async () => {
    const { stageAFixture } = await import("../fixtures");
    setAIProviderForTests(
      fakeAI({
        understand: async () => ({
          output: { ...stageAFixture, graph: { nodes: [], edges: [] }, audioScript: "Short." },
          ingestMode: "static",
          modelId: "m",
          usage: { tokensIn: 1, tokensOut: 1 },
        }),
      }).ai,
    );
    const { events } = await readSse(await route.POST(jsonRequest("/api/analyze", { url: VIDEO })));
    expect(types(events)).not.toContain("section:graph");
    expect(types(events)).not.toContain("section:audio");
    expect(events.at(-1)?.type).toBe("done");
    const id = (events.find((e) => e.type === "meta")!.data as { reportId: string }).reportId;
    const row = await repos.reports.getById(id);
    expect(row?.report?.graph).toBeNull();
    expect(row?.report?.audio).toBeNull();
  });

  it("returns IN_PROGRESS while another request holds a fresh claim", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow = fakeAI();
    setAIProviderForTests(
      fakeAI({
        understand: async (input, cb, signal) => {
          await gate;
          return slow.ai.understand(input, cb, signal);
        },
      }).ai,
    );
    const firstRes = await route.POST(jsonRequest("/api/analyze", { url: VIDEO }));
    const firstDone = readSse(firstRes);
    await vi.waitFor(async () => {
      expect((await repos.reports.getByHash(normalizeUrl(VIDEO).hash))?.status).toBe("pending");
      const second = await readSse(await route.POST(jsonRequest("/api/analyze", { url: VIDEO })));
      expect(errorOf(second.events)?.code).toBe("IN_PROGRESS");
    });
    release();
    expect((await firstDone).events.at(-1)?.type).toBe("done");
  });

  it("sends SSE heartbeat comments every 15s during long runs", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const base = fakeAI();
    setAIProviderForTests(
      fakeAI({
        understand: async (input, cb, signal) => {
          await gate;
          return base.ai.understand(input, cb, signal);
        },
      }).ai,
    );
    const res = await route.POST(jsonRequest("/api/analyze", { url: VIDEO }));
    const body = readSse(res);
    await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThanOrEqual(2)); // heartbeat + claim keep-alive
    vi.advanceTimersByTime(31_000);
    release();
    const { raw, events } = await body;
    expect(raw.match(/^: heartbeat$/gm)?.length).toBe(2);
    expect(events.at(-1)?.type).toBe("done");
  });
});

describe("POST /api/analyze — configuration", () => {
  it("fails fast with AI_NOT_CONFIGURED before fetching or creating rows", async () => {
    delete process.env.GEMINI_API_KEY;
    const fetchSpy = vi.fn(oembedFetch());
    vi.stubGlobal("fetch", fetchSpy);
    setAIProviderForTests(fakeAI().ai);
    const { events } = await readSse(await route.POST(jsonRequest("/api/analyze", { url: VIDEO })));
    expect(errorOf(events)?.code).toBe("AI_NOT_CONFIGURED");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await repos.reports.getByHash(normalizeUrl(VIDEO).hash)).toBeNull();
  });
});

describe("POST /api/analyze — timeouts and overload", () => {
  it("turns a Gemini timeout into a clear retryable error event", async () => {
    setAIProviderForTests(
      fakeAI({
        understand: async () => {
          throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
        },
      }).ai,
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { events } = await readSse(await route.POST(jsonRequest("/api/analyze", { url: VIDEO })));
    expect(events.at(-1)).toMatchObject({ type: "error", data: { code: "UPSTREAM_TIMEOUT", retryable: true } });
  });

  it("reports a 503 overload as retryable instead of a generic failure", async () => {
    const { toGeminiAppError } = await import("@/lib/ai/gemini/client");
    setAIProviderForTests(
      fakeAI({
        understand: async () => {
          throw toGeminiAppError(Object.assign(new Error("overloaded"), { status: 503 }), "m");
        },
      }).ai,
    );
    const { events } = await readSse(await route.POST(jsonRequest("/api/analyze", { url: VIDEO })));
    expect(events.at(-1)).toMatchObject({ type: "error", data: { code: "AI_FAILED", retryable: true, retryAfterSec: 30 } });
    expect((events.at(-1)!.data as { message: string }).message).toMatch(/overloaded/);
  });
});

describe("POST /api/analyze — transcript-first YouTube", () => {
  it("fetches captions, passes them to the AI as text and tells the user", async () => {
    const words = Array.from({ length: 80 }, (_, i) => `w${i}`).join(" ");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes("youtubei/v1/player")) {
          return Response.json({
            captions: {
              playerCaptionsTracklistRenderer: {
                captionTracks: [{ baseUrl: "https://www.youtube.com/api/timedtext?v=x", languageCode: "en" }],
              },
            },
          });
        }
        if (url.includes("timedtext")) return Response.json({ events: [{ tStartMs: 0, segs: [{ utf8: words }] }] });
        return oembedFetch()(input);
      }),
    );
    let received: string | null = null;
    setAIProviderForTests(
      fakeAI({
        understand: async (input, cb, signal) => {
          if (input.kind === "youtube") received = input.transcript;
          return fakeAI().ai.understand(input, cb, signal);
        },
      }).ai,
    );
    const { events } = await readSse(await route.POST(jsonRequest("/api/analyze", { url: VIDEO })));
    expect(received).toMatch(/^\[00:00\] w0 w1/);
    const statuses = events.filter((e) => e.type === "status").map((e) => (e.data as { message: string }).message);
    expect(statuses).toContain("Captions found — writing your report…");
    expect(events.at(-1)?.type).toBe("done");
  });

  it("says when it has to watch the video instead", async () => {
    setAIProviderForTests(fakeAI().ai);
    const { events } = await readSse(await route.POST(jsonRequest("/api/analyze", { url: VIDEO })));
    const statuses = events.filter((e) => e.type === "status").map((e) => (e.data as { message: string }).message);
    expect(statuses.some((m) => m.startsWith("No captions available"))).toBe(true);
  });
});

describe("isMachineTitle", () => {
  it("spots hash and slug titles but keeps human ones", async () => {
    const { isMachineTitle } = await import("@/lib/analyze");
    expect(isMachineTitle("3f5ee243547dee91fbd053c1c4a845aa Paper")).toBe(true);
    expect(isMachineTitle("some_very_long_file_name_without_spaces")).toBe(true);
    expect(isMachineTitle("Attention Is All You Need")).toBe(false);
  });
});
