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
  graph: {
    nodes: [
      { id: "AI Reasoning", label: "AI reasoning", detail: "The core subject: models that think before answering." },
      { id: "one-shot", label: "One-shot answers", detail: "Older chatbots answered in a single pass." },
      { id: "chain-of-thought", label: "Chain of thought", detail: "Hidden step-by-step working." },
    ],
    edges: [
      { from: "AI Reasoning", to: "chain-of-thought", label: "relies on" },
      { from: "one-shot", to: "AI Reasoning", label: "was replaced by" },
      { from: "one-shot", to: "missing-node", label: "dangling edge" },
    ],
  },
  audioScript: (
    "Here is the short version of this video. AI chatbots used to answer in one go, a bit like blurting out the first thing that comes to mind. " +
    "The newest ones slow down and work through a problem step by step before they reply. That hidden working is called a chain of thought. " +
    "It makes them much better at maths, code and planning, but it also makes each answer slower and more expensive. " +
    "If you remember one thing, remember this: when an AI takes a moment to think, it is usually checking its own work."
  ),
};

export const reportFixture: LaymanReport = {
  schemaVersion: REPORT_SCHEMA_VERSION,
  tldr: { subject: "Topic", pitch: "A plain explanation that is long enough to pass.", whyItMatters: "It matters.", readingTimeSec: 120 },
  breakdown: {
    sections: [{ heading: "Part one", summary: "Summary.", keyPoints: ["Point"], timestamp: { seconds: 65, label: "01:05" }, exploreQueries: [] }],
  },
  jargon: { terms: [] },
  graph: {
    nodes: [
      { id: "topic", label: "Topic", detail: "The core subject." },
      { id: "idea", label: "Key idea", detail: "What it says." },
    ],
    edges: [{ from: "topic", to: "idea", label: "explains" }],
  },
  audio: { script: "A short spoken summary. ".repeat(12).trim(), durationSec: 38 },
};

export interface FakeAICalls {
  understand: number;
}

export function fakeAI(overrides: Partial<AIProvider> = {}): { ai: AIProvider; calls: FakeAICalls } {
  const calls: FakeAICalls = { understand: 0 };
  const usage = { tokensIn: 100, tokensOut: 50 };
  const ai: AIProvider = {
    async understand(_input, cb) {
      calls.understand++;
      cb.onSubject?.(stageAFixture.subject);
      cb.onPitch?.(stageAFixture.pitch.slice(0, 40));
      return { output: stageAFixture, ingestMode: "agentic", modelId: "test-model", usage };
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
