import { describe, expect, it, vi } from "vitest";
import {
  fetchTranscript,
  formatTranscript,
  isUsableTranscript,
  mergeSegments,
  pickTrack,
} from "@/lib/ingest/youtube-transcript";

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("transcript formatting", () => {
  it("merges short caption lines into ~20 s blocks and cleans entities", () => {
    const merged = mergeSegments([
      { startSec: 0, text: "Hello &amp; welcome" },
      { startSec: 5, text: "[Music]" },
      { startSec: 12.7, text: "to the show" },
      { startSec: 25, text: "Part two" },
    ]);
    expect(merged).toEqual([
      { startSec: 0, text: "Hello & welcome to the show" },
      { startSec: 25, text: "Part two" },
    ]);
  });

  it("writes [MM:SS] lines", () => {
    const text = formatTranscript({ source: "youtube", lang: "en", segments: [{ startSec: 75, text: "A point" }] });
    expect(text).toBe("[01:15] A point");
  });

  it("rejects transcripts too short to summarise", () => {
    expect(isUsableTranscript({ source: "youtube", lang: "en", segments: [{ startSec: 0, text: "hi" }] })).toBe(false);
    expect(isUsableTranscript({ source: "youtube", lang: "en", segments: [{ startSec: 0, text: words(50) }] })).toBe(true);
  });

  it("prefers human English captions over auto-generated ones", () => {
    const tracks = [
      { languageCode: "fr", kind: undefined },
      { languageCode: "en", kind: "asr" },
      { languageCode: "en-GB", kind: undefined },
    ];
    expect(pickTrack(tracks)?.languageCode).toBe("en-GB");
  });
});

describe("fetchTranscript", () => {
  const signal = new AbortController().signal;

  it("uses Supadata when a key is set", async () => {
    const f = vi.fn(async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      expect(url).toContain("api.supadata.ai/v1/transcript");
      expect(url).toContain("mode=native");
      return json({ content: [{ text: words(60), offset: 2000, duration: 3000 }], lang: "en" });
    });
    const t = await fetchTranscript("dQw4w9WgXcQ", { apiKey: "k", signal, fetchImpl: f as typeof fetch });
    expect(t?.source).toBe("supadata");
    expect(t?.segments[0]?.startSec).toBe(2);
  });

  it("polls a Supadata job for long videos", async () => {
    let polls = 0;
    const f = vi.fn(async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/transcript?")) return json({ jobId: "job1" }, 202);
      polls++;
      return polls < 2
        ? json({ status: "active" })
        : json({ status: "completed", content: [{ text: words(60), offset: 0 }], lang: "en" });
    });
    const t = await fetchTranscript("dQw4w9WgXcQ", { apiKey: "k", signal, fetchImpl: f as typeof fetch, budgetMs: 5000 });
    expect(t?.source).toBe("supadata");
    expect(polls).toBe(2);
  });

  it("falls back to YouTube caption tracks without a key", async () => {
    const f = vi.fn(async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("youtubei/v1/player")) {
        return json({
          captions: {
            playerCaptionsTracklistRenderer: {
              captionTracks: [{ baseUrl: "https://www.youtube.com/api/timedtext?v=x&lang=en", languageCode: "en" }],
            },
          },
        });
      }
      expect(url).toContain("fmt=json3");
      return json({ events: [{ tStartMs: 1500, segs: [{ utf8: words(30) }] }, { tStartMs: 30000, segs: [{ utf8: words(30) }] }] });
    });
    const t = await fetchTranscript("dQw4w9WgXcQ", { signal, fetchImpl: f as typeof fetch });
    expect(t?.source).toBe("youtube");
    expect(t?.segments).toHaveLength(2);
  });

  it("returns null (never throws) when no captions exist or YouTube blocks us", async () => {
    const none = vi.fn(async () => json({ playabilityStatus: { status: "LOGIN_REQUIRED" } }));
    await expect(fetchTranscript("dQw4w9WgXcQ", { signal, fetchImpl: none as typeof fetch })).resolves.toBeNull();
    const boom = vi.fn(async () => {
      throw new Error("ECONNRESET");
    });
    await expect(fetchTranscript("dQw4w9WgXcQ", { apiKey: "k", signal, fetchImpl: boom as typeof fetch })).resolves.toBeNull();
  });

  it("refuses caption URLs that point outside YouTube", async () => {
    const f = vi.fn(async () =>
      json({
        captions: {
          playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: "http://169.254.169.254/latest", languageCode: "en" }] },
        },
      }),
    );
    await expect(fetchTranscript("dQw4w9WgXcQ", { signal, fetchImpl: f as typeof fetch })).resolves.toBeNull();
    expect(f).toHaveBeenCalledTimes(1);
  });
});
