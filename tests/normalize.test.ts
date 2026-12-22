import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors";
import { extractYouTubeId, normalizeUrl, parseYouTubeTime } from "@/lib/ingest/normalize";

const ID = "dQw4w9WgXcQ";
const CANON = `https://youtube.com/watch?v=${ID}`;

describe("normalizeUrl — YouTube", () => {
  it.each([
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?v=${ID}&si=abc123&feature=share`,
    `https://m.youtube.com/watch?v=${ID}&list=PL123&index=2`,
    `https://youtu.be/${ID}?si=trackme`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube.com/live/${ID}?feature=shared`,
    `https://music.youtube.com/watch?v=${ID}`,
    `youtu.be/${ID}`,
    `HTTPS://WWW.YOUTUBE.COM/watch?v=${ID}#comments`,
  ])("canonicalises %s", (input) => {
    const n = normalizeUrl(input);
    expect(n.kind).toBe("youtube");
    expect(n.videoId).toBe(ID);
    expect(n.normalizedUrl).toBe(CANON);
  });

  it("gives every variant the same cache hash", () => {
    const hashes = new Set([`https://youtu.be/${ID}`, `https://www.youtube.com/watch?v=${ID}&t=42`].map((u) => normalizeUrl(u).hash));
    expect(hashes.size).toBe(1);
    expect([...hashes][0]).toMatch(/^[a-f0-9]{64}$/);
  });

  it("keeps the start time out of the cache key but exposes it", () => {
    const n = normalizeUrl(`https://youtu.be/${ID}?t=1m30s`);
    expect(n.normalizedUrl).toBe(CANON);
    expect(n.startSec).toBe(90);
  });

  it("rejects YouTube links that are not a single video", () => {
    expect(() => normalizeUrl("https://www.youtube.com/@somechannel")).toThrow(AppError);
    expect(() => normalizeUrl("https://www.youtube.com/watch?v=short")).toThrow(/single video/);
  });

  it("parses YouTube time formats", () => {
    expect(parseYouTubeTime("75")).toBe(75);
    expect(parseYouTubeTime("90s")).toBe(90);
    expect(parseYouTubeTime("1h2m3s")).toBe(3723);
    expect(parseYouTubeTime("abc")).toBeNull();
    expect(parseYouTubeTime(null)).toBeNull();
  });

  it("extracts ids only from YouTube hosts", () => {
    expect(extractYouTubeId(new URL(`https://notyoutube.com/watch?v=${ID}`))).toBeNull();
  });
});

describe("normalizeUrl — web", () => {
  it("strips tracking params, fragments, default port and trailing slash; sorts params", () => {
    const n = normalizeUrl("https://www.Example.com:443/Blog/Post/?utm_source=x&b=2&UTM_medium=y&a=1&fbclid=zz&gclid=1#section");
    expect(n.kind).toBe("web");
    expect(n.normalizedUrl).toBe("https://www.example.com/Blog/Post?a=1&b=2");
    expect(n.hash).toBe(normalizeUrl("https://example.com/Blog/Post?a=1&b=2").hash);
  });

  it("adds https when the scheme is missing", () => {
    expect(normalizeUrl("example.com/article").normalizedUrl).toBe("https://example.com/article");
  });

  it("keeps meaningful query params", () => {
    expect(normalizeUrl("https://news.ycombinator.com/item?id=123").normalizedUrl).toBe("https://news.ycombinator.com/item?id=123");
  });

  it.each(["ftp://example.com/file", "javascript:alert(1)", "file:///etc/passwd", "data:text/html,hi"])(
    "blocks non-http protocol %s",
    (input) => {
      expect(() => normalizeUrl(input)).toThrow(expect.objectContaining({ code: "BLOCKED_URL" }));
    },
  );

  it("blocks embedded credentials", () => {
    expect(() => normalizeUrl("https://user:pass@example.com")).toThrow(expect.objectContaining({ code: "BLOCKED_URL" }));
  });

  it("rejects garbage", () => {
    expect(() => normalizeUrl("   ")).toThrow(expect.objectContaining({ code: "INVALID_URL" }));
    expect(() => normalizeUrl("http://")).toThrow(AppError);
  });
});
