import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as GeminiClient from "@/lib/ai/gemini/client";
import { resetEnvCache } from "@/lib/env";
import { stageAFixture } from "./fixtures";

type Behaviour = "ok" | "busy" | "busy-in-stream" | "breaks-off" | "slow" | "hang" | "stalls";
const behaviours = new Map<string, Behaviour[]>();
const calls: { model: string; hasTranscript: boolean; hasVideo: boolean }[] = [];

vi.mock("@/lib/ai/gemini/client", async (importOriginal) => {
  const real = await importOriginal<typeof GeminiClient>();
  return {
    ...real,
    getGemini: () => ({
      models: {
        generateContentStream: async (params: {
          model: string;
          contents: { parts: { text?: string; fileData?: unknown }[] }[];
          config: { abortSignal: AbortSignal };
        }) => {
          const parts = params.contents[0]!.parts;
          calls.push({
            model: params.model,
            hasTranscript: parts.some((p) => p.text?.includes("youtube-transcript")),
            hasVideo: parts.some((p) => p.fileData !== undefined),
          });
          const queue = behaviours.get(params.model) ?? ["ok"];
          const b = queue.length > 1 ? queue.shift()! : queue[0]!;
          if (b === "busy") throw Object.assign(new Error("UNAVAILABLE"), { status: 503 });
          if (b === "busy-in-stream" || b === "breaks-off") {
            return (async function* () {
              if (b === "breaks-off") yield { candidates: [{ content: { parts: [{ text: '{"subject":"Half a thought","pitch":"It star' }] } }] };
              throw new Error('got status: UNAVAILABLE. {"error":{"code":503,"message":"high demand","status":"UNAVAILABLE"}}');
            })();
          }
          if (b === "slow") {
            return (async function* () {
              await new Promise((r) => setTimeout(r, 45));
              yield { candidates: [{ content: { parts: [{ text: JSON.stringify(stageAFixture) }] } }] };
            })();
          }
          if (b === "hang" || b === "stalls") {
            return (async function* () {
              if (b === "stalls") yield { candidates: [{ content: { parts: [{ text: '{"subject":"Half a thought","pitch":"It star' }] } }] };
              await new Promise((_, reject) =>
                params.config.abortSignal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
              );
            })();
          }
          return (async function* () {
            yield { candidates: [{ content: { parts: [{ text: JSON.stringify(stageAFixture) }] } }] };
          })();
        },
      },
    }),
  };
});

const { GeminiProvider, modelLabel, modelChain } = await import("@/lib/ai/gemini/provider");


const meta = {
  videoId: "dQw4w9WgXcQ",
  title: "A video",
  author: "Channel",
  thumbnailUrl: "",
  durationSec: 300,
  description: null,
  hasCaptions: null,
};

beforeEach(() => {
  behaviours.clear();
  calls.length = 0;
  Object.assign(process.env, {
    GEMINI_API_KEY: "test",
    GEMINI_TEXT_MODEL: "lite",
    GEMINI_VIDEO_MODEL: "lite",
    GEMINI_FALLBACK_MODELS: "hydrogen,flash",
    TEXT_HEDGE_MS: "20",
    STREAM_STALL_MS: "60",
    VIDEO_HEDGE_MS: "20",
    TEXT_ATTEMPT_TIMEOUT_MS: "60",
    VIDEO_ATTEMPT_TIMEOUT_MS: "60",
    VIDEO_PROCESSING: "static",
  });
  resetEnvCache();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

const run = async (transcript: string | null) => {
  const statuses: string[] = [];
  const result = await new GeminiProvider().understand(
    { kind: "youtube", watchUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", meta, transcript },
    { onStatus: (m) => statuses.push(m) },
    new AbortController().signal,
  );
  return { result, statuses };
};

describe("Gemini provider: transcript-first and model switching", () => {
  it("uses the transcript as text when captions exist (no video ingestion)", async () => {
    const { result } = await run("[00:00] hello world");
    expect(result.ingestMode).toBe("transcript");
    expect(calls).toEqual([{ model: "lite", hasTranscript: true, hasVideo: false }]);
  });

  it("watches the video only when there is no transcript", async () => {
    const { result } = await run(null);
    expect(result.ingestMode).toBe("static");
    expect(calls[0]).toMatchObject({ hasVideo: true, hasTranscript: false });
  });

  it("switches at once when a model is busy, and says so", async () => {
    behaviours.set("lite", ["busy"]);
    const { result, statuses } = await run("[00:00] hello");
    expect(result.modelId).toBe("hydrogen");
    expect(calls.map((c) => c.model)).toEqual(["lite", "hydrogen"]);
    expect(statuses).toEqual(["Lite is busy. Switching to Hydrogen…"]);
  });

  it("recognises an overload reported inside the stream (the live BBC failure)", async () => {
    behaviours.set("lite", ["busy-in-stream"]);
    expect((await run("[00:00] hello")).result.modelId).toBe("hydrogen");
  });

  it("recovers when the model breaks off halfway through", async () => {
    behaviours.set("lite", ["breaks-off"]);
    const { result } = await run("[00:00] hello");
    expect(result.modelId).toBe("hydrogen");
    expect(result.output.subject).toBe(stageAFixture.subject);
  });

  it("replaces a model that goes silent halfway through (the live TED failure)", async () => {
    behaviours.set("lite", ["stalls"]);
    const { result } = await run("[00:00] hello");
    expect(result.modelId).toBe("hydrogen");
    expect(result.output.subject).toBe(stageAFixture.subject);
  });

  it("starts a second model alongside a quiet one; first to write wins", async () => {
    behaviours.set("lite", ["slow"]);
    const { result, statuses } = await run("[00:00] hello");
    expect(calls.map((c) => c.model)).toEqual(["lite", "hydrogen"]);
    expect(result.modelId).toBe("hydrogen");
    expect(statuses[0]).toContain("taking a while");
  });

  it("survives models that hang", async () => {
    behaviours.set("lite", ["hang"]);
    behaviours.set("hydrogen", ["hang"]);
    expect((await run("[00:00] hello")).result.modelId).toBe("flash");
  });

  it("gives a clear retryable error when every model stays busy", async () => {
    for (const m of ["lite", "hydrogen", "flash"]) behaviours.set(m, ["busy"]);
    await expect(run("[00:00] hello")).rejects.toMatchObject({ code: "AI_FAILED", retryable: true });
  }, 20000);
});

describe("model helpers", () => {
  it("labels and chains models", () => {
    expect(modelLabel("gemini-3.5-flash-lite")).toBe("Gemini 3.5 Flash-Lite");
    expect(modelLabel("gemini-4-hydrogen")).toBe("Gemini 4 Hydrogen");
    expect(modelChain("a", ["b", "a", "c", "b"])).toEqual(["a", "b", "c"]);
  });
});
