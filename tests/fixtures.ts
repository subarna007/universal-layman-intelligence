import type { StageAOutput } from "@/lib/ai/prompts";
import type { AIProvider } from "@/lib/ai/provider";
import { REPORT_SCHEMA_VERSION, type LaymanReport } from "@/lib/schemas/report";

export const stageAFixture: StageAOutput = {
  subject: "Large language model reasoning",
  pitch:
    "AI chatbots are getting better at thinking step by step before they answer. This video explains how that works and why it makes them more useful for hard problems.",
  whyItMatters: "It changes how much you can trust an AI with maths, code and planning.",
  sections: [
    {
      heading: "Why old chatbots guessed",
      summary: "Earlier models answered in one shot, like blurting out the first thing that comes to mind.",
      keyPoints: ["One-shot answers", "Fast but error-prone"],
      timestampSec: 95,
      exploreQueries: ["how do chatbots generate text"],
    },
    {
      heading: "Thinking before answering",
      summary: "New models write out hidden working, like scratch paper, and check it before replying.",
      keyPoints: ["Hidden reasoning", "Better at maths"],
      timestampSec: 12,
      exploreQueries: ["chain of thought prompting"],
    },
  ],
  terms: [
    {
      term: "LLM",
      expansion: "Large Language Model",
      plainMeaning: "A program trained on huge amounts of text to predict the next word.",
      analogy: "Like autocomplete on your phone, but read the whole internet.",
      searchQuery: "what is a large language model",
    },
    {
      term: "llm",
      expansion: null,
      plainMeaning: "Duplicate that should be removed.",
      analogy: "Duplicate.",
      searchQuery: "llm",
    },
  ],
};

export const timelineOutputFixture = {
  topic: "AI reasoning",
  past: { headline: "Rule-based systems", narrative: "Experts hand-wrote rules.", keyFacts: ["1980s expert systems"], timeframe: "1970s-2010s" },
  present: { headline: "Reasoning models", narrative: "Models think step by step.", keyFacts: ["2024 reasoning models"], timeframe: "2026" },
  future: {
    headline: "Agents",
    narrative: "Models that plan and act over hours.",
    keyFacts: ["Longer autonomy"],
    timeframe: "2027-2030",
    confidence: "likely" as const,
  },
};

export const reportFixture: LaymanReport = {
  schemaVersion: REPORT_SCHEMA_VERSION,
  tldr: { subject: "Topic", pitch: "A plain explanation that is long enough to pass.", whyItMatters: "It matters.", readingTimeSec: 120 },
  breakdown: {
    sections: [{ heading: "Part one", summary: "Summary.", keyPoints: ["Point"], timestamp: { seconds: 65, label: "01:05" }, exploreQueries: [] }],
  },
  timeline: { ...timelineOutputFixture, sources: [{ title: "Example", url: "https://example.com/a", domain: "example.com" }] },
  jargon: { terms: [] },
  blindSpots: { items: [{ kind: "omission", point: "Skipped costs.", severity: "notable" }], sources: [] },
};

export interface FakeAICalls {
  timelineCtx: { title: string; subject: string; url: string }[];
  blindCtx: { title: string; subject: string; url: string }[];
}

export function fakeAI(overrides: Partial<AIProvider> = {}): { ai: AIProvider; calls: FakeAICalls } {
  const calls: FakeAICalls = { timelineCtx: [], blindCtx: [] };
  const usage = { tokensIn: 100, tokensOut: 50 };
  const ai: AIProvider = {
    async understand(_input, cb) {
      cb.onSubject?.(stageAFixture.subject);
      cb.onPitch?.(stageAFixture.pitch.slice(0, 40));
      return { output: stageAFixture, ingestMode: "agentic", modelId: "test-model", usage };
    },
    async researchTimeline(ctx) {
      calls.timelineCtx.push(ctx);
      return { output: timelineOutputFixture, sources: [{ title: "Src", url: "https://example.com/s", domain: "example.com" }], usage };
    },
    async researchBlindSpots(ctx) {
      calls.blindCtx.push(ctx);
      return { output: { items: [{ kind: "counterpoint", point: "Some experts disagree.", severity: "minor" }] }, sources: [], usage };
    },
    async answer() {
      return { output: "An answer.", sources: [], usage };
    },
    async synthesize() {
      return "Synthesized.";
    },
    ...overrides,
  };
  return { ai, calls };
}
