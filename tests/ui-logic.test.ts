import { describe, expect, it } from "vitest";
import { layoutGraph, wrapLabel } from "@/components/report/KnowledgeGraph";
import { splitSentences } from "@/components/report/ListenPanel";

describe("listen mode", () => {
  it("splits a script into speakable sentences", () => {
    expect(splitSentences("Hello there. How are you? Great! And the end")).toEqual([
      "Hello there.",
      "How are you?",
      "Great!",
      "And the end",
    ]);
  });
});

describe("knowledge graph layout", () => {
  it("puts the core subject in the centre and the rest around it", () => {
    const nodes = layoutGraph({
      nodes: [
        { id: "a", label: "Core", detail: "d" },
        { id: "b", label: "B", detail: "d" },
        { id: "c", label: "C", detail: "d" },
      ],
      edges: [],
    });
    expect(nodes[0]).toMatchObject({ id: "a", center: true, x: 360, y: 220 });
    expect(nodes.slice(1).every((n) => !n.center && Math.hypot(n.x - 360, n.y - 220) > 100)).toBe(true);
  });

  it("wraps long labels to two lines", () => {
    expect(wrapLabel("Short")).toEqual(["Short"]);
    expect(wrapLabel("National artificial intelligence strategy").length).toBeLessThanOrEqual(2);
  });
});
