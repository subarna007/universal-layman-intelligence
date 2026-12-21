import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as GeminiClient from "@/lib/ai/gemini/client";
import { resetEnvCache } from "@/lib/env";
import { stageAFixture } from "./fixtures";

type Behaviour = "ok" | "busy" | "hang";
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
          if (b === "hang") {
            return (async function* () {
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

  it("retries a busy model once, then switches and says so", async () => {
    behaviours.set("lite", ["busy", "busy"]);
    const { result, statuses } = await run("[00:00] hello");
    expect(result.modelId).toBe("hydrogen");
    expect(calls.map((c) => c.model)).toEqual(["lite", "lite", "hydrogen"]);
    expect(statuses).toEqual(["Lite is busy — retrying…", "Lite is busy — switching to Hydrogen…"]);
  });

  it("abandons a model that hangs past its first-output cap and moves on at once", async () => {
    behaviours.set("lite", ["hang"]);
    behaviours.set("hydrogen", ["hang"]);
    const started = Date.now();
    const { result, statuses } = await run("[00:00] hello");
    expect(result.modelId).toBe("flash");
    expect(calls.map((c) => c.model)).toEqual(["lite", "hydrogen", "flash"]);
    expect(statuses.every((s) => s.includes("slow to respond"))).toBe(true);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("fails with a retryable error when every model is busy", async () => {
    for (const m of ["lite", "hydrogen", "flash"]) behaviours.set(m, ["busy"]);
    await expect(run("[00:00] hello")).rejects.toMatchObject({ status: 503 });
  }, 15000);
});

describe("model helpers", () => {
  it("labels and chains models", () => {
    expect(modelLabel("gemini-3.5-flash-lite")).toBe("Gemini 3.5 Flash-Lite");
    expect(modelLabel("gemini-4-hydrogen")).toBe("Gemini 4 Hydrogen");
    expect(modelChain("a", ["b", "a", "c", "b"])).toEqual(["a", "b", "c"]);
  });
});
