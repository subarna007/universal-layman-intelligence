import { describe, expect, it } from "vitest";
import { splitJargon } from "@/components/report/JargonText";
import { firstSentence } from "@/components/report/TldrCard";

const term = (t: string, expansion: string | null = null) => ({ term: t, expansion, plainMeaning: "m", analogy: "a", searchQuery: "q" });

describe("splitJargon", () => {
  it("marks only the first mention and keeps the text intact", () => {
    const text = "A neuron fires. The neuron rests.";
    const out = splitJargon(text, [term("neuron")]);
    expect(out.map((p) => p.text).join("")).toBe(text);
    expect(out.filter((p) => p.term)).toHaveLength(1);
  });
  it("prefers the longest term, accepts plurals and ignores parts of words", () => {
    const out = splitJargon("Neural networks beat a net in the internet", [term("net"), term("neural network")]);
    expect(out.filter((p) => p.term).map((p) => p.text)).toEqual(["Neural networks", "net"]);
  });
  it("handles terms with regex characters", () => {
    expect(splitJargon("Use C++ here", [term("C++")]).find((p) => p.term)?.text).toBe("C++");
  });
});

describe("firstSentence", () => {
  it("splits at the first full stop but not inside numbers", () => {
    expect(firstSentence("It cost 3.5 million. Wow.")).toEqual(["It cost 3.5 million.", " Wow."]);
    expect(firstSentence("No stop")).toEqual(["No stop", ""]);
  });
});
