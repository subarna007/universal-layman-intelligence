import { describe, expect, it } from "vitest";
import { toGeminiJsonSchema } from "@/lib/ai/json-schema";
import { mapStageA } from "@/lib/ai/pipeline";
import { StageAOutputSchema } from "@/lib/ai/prompts";
import { parseStageA, readPartialStageA } from "@/lib/ai/gemini/provider";
import {
  BreakdownSchema,
  estimateReadingTimeSec,
  formatTimestamp,
  LaymanReportSchema,
  TimestampSchema,
  TldrSchema,
  toTimestamp,
} from "@/lib/schemas/report";
import { reportFixture, stageAFixture } from "./fixtures";

describe("LaymanReportSchema", () => {
  it("accepts a complete report", () => {
    expect(LaymanReportSchema.parse(reportFixture)).toEqual(reportFixture);
  });

  it("accepts a report without graph or audio (optional enhancements)", () => {
    expect(LaymanReportSchema.safeParse({ ...reportFixture, graph: null, audio: null }).success).toBe(true);
  });

  it("rejects a wrong schema version", () => {
    expect(LaymanReportSchema.safeParse({ ...reportFixture, schemaVersion: 1 }).success).toBe(false);
  });

  it("clamps over-long model strings instead of failing", () => {
    const parsed = TldrSchema.parse({ subject: "S".repeat(500), pitch: "p".repeat(5000), whyItMatters: "w", readingTimeSec: 60 });
    expect(parsed.subject.length).toBeLessThanOrEqual(120);
    expect(parsed.pitch.length).toBeLessThanOrEqual(700);
    expect(parsed.pitch.endsWith("…")).toBe(true);
  });

  it("clamps over-long arrays", () => {
    const section = { heading: "h", summary: "s", keyPoints: Array(20).fill("k"), timestamp: null, exploreQueries: [] };
    const parsed = BreakdownSchema.parse({ sections: Array(30).fill(section) });
    expect(parsed.sections).toHaveLength(12);
    expect(parsed.sections[0]!.keyPoints).toHaveLength(6);
  });

  it("rejects empty required text and empty breakdowns", () => {
    expect(TldrSchema.safeParse({ subject: "", pitch: "x".repeat(30), whyItMatters: "w", readingTimeSec: 1 }).success).toBe(false);
    expect(BreakdownSchema.safeParse({ sections: [] }).success).toBe(false);
  });

  it("validates timestamp labels", () => {
    expect(TimestampSchema.safeParse({ seconds: 5, label: "00:05" }).success).toBe(true);
    expect(TimestampSchema.safeParse({ seconds: 5, label: "5 sec" }).success).toBe(false);
  });
});

describe("timestamps", () => {
  it("formats MM:SS and H:MM:SS", () => {
    expect(formatTimestamp(65)).toBe("01:05");
    expect(formatTimestamp(3723)).toBe("1:02:03");
  });

  it("clamps to duration and drops hallucinated offsets", () => {
    expect(toTimestamp(93, 90)).toEqual({ seconds: 89, label: "01:29" }); // within 5s tolerance
    expect(toTimestamp(100, 90)).toBeNull();
    expect(toTimestamp(5000, 600)).toBeNull();
    expect(toTimestamp(-3, null)).toBeNull();
    expect(toTimestamp(null, 600)).toBeNull();
    expect(toTimestamp(42.9, null)).toEqual({ seconds: 42, label: "00:42" });
  });

  it("estimates reading time with a 30s floor", () => {
    expect(estimateReadingTimeSec("short")).toBe(30);
    expect(estimateReadingTimeSec("word ".repeat(440))).toBe(120);
  });
});

describe("Stage A model contract", () => {
  it("produces a Gemini-safe JSON schema with subject first", () => {
    const schema = toGeminiJsonSchema(StageAOutputSchema) as { properties: Record<string, unknown>; required: string[] };
    const json = JSON.stringify(schema);
    expect(json).not.toContain("$schema");
    expect(json).not.toContain('"pattern"');
    expect(json).not.toMatch(/maxLength|minLength|maxItems|minItems/);
    expect(json).not.toContain("9007199254740991");
    expect(Object.keys(schema.properties)[0]).toBe("subject");
    expect(schema.required).toContain("terms");
  });

  it("parses fenced JSON and rejects malformed output", () => {
    expect(parseStageA("```json\n" + JSON.stringify(stageAFixture) + "\n```").subject).toBe(stageAFixture.subject);
    expect(() => parseStageA('{"subject": "x"')).toThrow(expect.objectContaining({ code: "AI_INVALID_OUTPUT" }));
    expect(() => parseStageA('{"subject": "x"}')).toThrow(expect.objectContaining({ code: "AI_INVALID_OUTPUT" }));
  });

  it("detects the subject only once it is complete in streamed partial JSON", () => {
    expect(readPartialStageA('{"subject": "Large lang')).toEqual({});
    expect(readPartialStageA('{"subject": "Large language models", "pit')).toMatchObject({ subject: "Large language models" });
    expect(readPartialStageA('{"subject": "LLMs", "pitch": "AI chatbots are')).toEqual({ subject: "LLMs", pitch: "AI chatbots are" });
    expect(readPartialStageA("not json at all")).toEqual({});
  });

  it("maps Stage A output: sorted timestamps for video, deduped jargon", () => {
    const { breakdown, jargon, tldr } = mapStageA(stageAFixture, { withTimestamps: true, durationSec: 600 });
    expect(breakdown.sections.map((s) => s.timestamp?.label)).toEqual(["00:12", "01:35"]);
    expect(jargon.terms).toHaveLength(1);
    expect(tldr.readingTimeSec).toBeGreaterThanOrEqual(30);
    expect(breakdown.sections[0]?.heading).toBe("Thinking before answering");
  });

  it("builds a valid graph: normalised ids, dangling edges dropped", () => {
    const { graph } = mapStageA(stageAFixture, { withTimestamps: false, durationSec: null });
    expect(graph?.nodes.map((n) => n.id)).toEqual(["ai-reasoning", "one-shot", "chain-of-thought"]);
    expect(graph?.edges).toEqual([
      { from: "ai-reasoning", to: "chain-of-thought", label: "relies on" },
      { from: "one-shot", to: "ai-reasoning", label: "was replaced by" },
    ]);
  });

  it("builds a speakable audio script with an estimated length", () => {
    const { audio } = mapStageA(
      { ...stageAFixture, audioScript: `**Hello** # there. ${stageAFixture.audioScript}` },
      { withTimestamps: false, durationSec: null },
    );
    expect(audio?.script).not.toMatch(/[*#]/);
    expect(audio?.durationSec).toBeGreaterThan(15);
  });

  it("drops a malformed graph or a too-short script instead of failing the report", () => {
    const out = mapStageA(
      { ...stageAFixture, graph: { nodes: [{ id: "x", label: "Only", detail: "One node" }], edges: [] }, audioScript: "Too short." },
      { withTimestamps: false, durationSec: null },
    );
    expect(out.graph).toBeNull();
    expect(out.audio).toBeNull();
    expect(out.tldr.subject).toBe(stageAFixture.subject);
  });

  it("drops timestamps for documents", () => {
    const { breakdown } = mapStageA(stageAFixture, { withTimestamps: false, durationSec: null });
    expect(breakdown.sections.every((s) => s.timestamp === null)).toBe(true);
  });
});

describe("describeGeminiError", () => {
  it("extracts the API message, keeps the status and redacts keys", async () => {
    const { describeGeminiError } = await import("@/lib/ai/gemini/provider");
    const err = Object.assign(
      new Error('got status: 400 Bad Request. {"error":{"code":400,"message":"Request contains an invalid argument.","status":"INVALID_ARGUMENT"}}'),
      { status: 400 },
    );
    expect(describeGeminiError(err)).toBe("400 Request contains an invalid argument.");
    expect(describeGeminiError(new Error("fetch https://x?key=SECRET123 failed"))).toBe("fetch https://x?key=REDACTED failed");
  });
});

describe("buildYouTubePart", () => {
  it("sets a mime type whenever media processing is set, and omits processing for static", async () => {
    const { buildYouTubePart } = await import("@/lib/ai/gemini/provider");
    const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    expect(buildYouTubePart(url, "agentic")).toEqual({
      fileData: { fileUri: url, mimeType: "video/mp4" },
      mediaProcessing: "AGENTIC",
    });
    const staticPart = buildYouTubePart(url, "static");
    expect(staticPart).toEqual({ fileData: { fileUri: url } });
    expect(staticPart).not.toHaveProperty("mediaProcessing");
  });
});

describe("videoModeOrder", () => {
  it("uses fast static watching first for normal or unknown-length videos in auto mode", async () => {
    const { videoModeOrder } = await import("@/lib/ai/gemini/provider");
    expect(videoModeOrder("auto", null, 20)).toEqual(["static", "agentic"]);
    expect(videoModeOrder("auto", 5 * 60, 20)).toEqual(["static", "agentic"]);
    expect(videoModeOrder("auto", 45 * 60, 20)).toEqual(["agentic", "static"]);
    expect(videoModeOrder("agentic", 60, 20)).toEqual(["agentic", "static"]);
    expect(videoModeOrder("static", 3600, 20)).toEqual(["static", "agentic"]);
  });
});
