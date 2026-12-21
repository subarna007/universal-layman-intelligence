import { describe, expect, it, vi } from "vitest";
import { backoffDelay, withRetry } from "@/lib/retry";
import { encodeComment, encodeEvent, SseParser, type StreamEvent } from "@/lib/sse";

const dec = new TextDecoder();

describe("SSE encode/parse", () => {
  it("round-trips events across arbitrary chunk boundaries and ignores heartbeats", () => {
    const events: StreamEvent[] = [
      { type: "status", data: { stage: "ingesting", message: "Fetching…" } },
      { type: "partial", data: { key: "tldr", pitch: "Hello\nworld" } },
      { type: "error", data: { code: "RATE_LIMITED", message: "Slow down", retryable: true, retryAfterSec: 30 } },
    ];
    const wire = dec.decode(encodeComment("heartbeat")) + events.map((e) => dec.decode(encodeEvent(e))).join("") + dec.decode(encodeComment("heartbeat"));
    const parser = new SseParser();
    const out: StreamEvent[] = [];
    for (let i = 0; i < wire.length; i += 7) out.push(...parser.push(wire.slice(i, i + 7)));
    expect(out).toEqual(events);
  });

  it("drops events that fail schema validation", () => {
    const parser = new SseParser();
    expect(parser.push('event: section\ndata: {"key":"tldr","data":{"subject":""}}\n\n')).toEqual([]);
    expect(parser.push("event: unknown\ndata: {}\n\n")).toEqual([]);
  });
});

describe("withRetry", () => {
  it("retries with backoff then succeeds", async () => {
    const sleep = vi.fn(async () => undefined);
    let n = 0;
    const result = await withRetry(
      async () => {
        n++;
        if (n < 3) throw new Error("flaky");
        return "ok";
      },
      { attempts: 3, sleep, random: () => 1, baseDelayMs: 100 },
    );
    expect(result).toBe("ok");
    expect(sleep.mock.calls.map((c) => (c as unknown[])[0])).toEqual([100, 200]);
  });

  it("stops when shouldRetry says no", async () => {
    const fn = vi.fn(async () => {
      throw new Error("fatal");
    });
    await expect(withRetry(fn, { attempts: 5, shouldRetry: () => false, sleep: async () => undefined })).rejects.toThrow("fatal");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("gives up after the attempt budget", async () => {
    const fn = vi.fn(async () => {
      throw new Error("down");
    });
    await expect(withRetry(fn, { attempts: 3, sleep: async () => undefined })).rejects.toThrow("down");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("honours abort signals", async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(withRetry(async () => "x", { signal: ac.signal })).rejects.toBeDefined();
  });

  it("caps full-jitter delay", () => {
    expect(backoffDelay(10, 400, 5000, () => 1)).toBe(5000);
    expect(backoffDelay(1, 400, 5000, () => 0.5)).toBe(200);
  });
});
