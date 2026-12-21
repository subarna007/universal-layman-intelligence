import { describe, expect, it, vi } from "vitest";
import { runWithModelFallback } from "@/lib/ai/gemini/client";
import { toAppError } from "@/lib/errors";
import { initialStreamState, reportStreamReducer } from "@/hooks/use-report-stream";

const apiErr = (status: number) => Object.assign(new Error(`status ${status}`), { status });

describe("runWithModelFallback", () => {
  it("switches to the fallback model when the primary is overloaded", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const run = vi.fn(async (m: string) => {
      if (m === "primary") throw apiErr(503);
      return `ok from ${m}`;
    });
    await expect(runWithModelFallback("primary", "backup", run)).resolves.toBe("ok from backup");
    expect(run.mock.calls.map((c) => c[0])).toEqual(["primary", "backup"]);
  });

  it("also falls back on 429", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const run = vi.fn(async (m: string) => {
      if (m === "primary") throw apiErr(429);
      return m;
    });
    await expect(runWithModelFallback("primary", "backup", run)).resolves.toBe("backup");
  });

  it("does not fall back on input errors, without a fallback, or once output has streamed", async () => {
    const bad = vi.fn(async () => {
      throw apiErr(400);
    });
    await expect(runWithModelFallback("primary", "backup", bad)).rejects.toMatchObject({ status: 400 });
    expect(bad).toHaveBeenCalledTimes(1);

    const busy = vi.fn(async () => {
      throw apiErr(503);
    });
    await expect(runWithModelFallback("primary", undefined, busy)).rejects.toMatchObject({ status: 503 });
    await expect(runWithModelFallback("primary", "primary", busy)).rejects.toMatchObject({ status: 503 });
    await expect(runWithModelFallback("primary", "backup", busy, () => false)).rejects.toMatchObject({ status: 503 });
  });
});

describe("timeouts become clear, retryable errors", () => {
  it("maps TimeoutError and AbortError to UPSTREAM_TIMEOUT", () => {
    const t = new DOMException("The operation was aborted due to timeout", "TimeoutError");
    expect(toAppError(t)).toMatchObject({ code: "UPSTREAM_TIMEOUT", retryable: true });
    expect(toAppError(new DOMException("x", "AbortError"))).toMatchObject({ code: "UPSTREAM_TIMEOUT" });
  });
});

describe("report stream reducer never stays stuck", () => {
  it("turns a stream that closes without `done` into a retryable error", () => {
    const streaming = reportStreamReducer(initialStreamState, { type: "start" });
    const ended = reportStreamReducer(streaming, { type: "streamEnded" });
    expect(ended.phase).toBe("error");
    expect(ended.error).toMatchObject({ code: "STREAM_INTERRUPTED", retryable: true });
  });

  it("keeps a finished report when the stream then closes", () => {
    let s = reportStreamReducer(initialStreamState, { type: "start" });
    s = reportStreamReducer(s, { type: "event", event: { type: "done", data: { reportId: "r", cached: false, tokensIn: 1, tokensOut: 1 } } });
    expect(reportStreamReducer(s, { type: "streamEnded" }).phase).toBe("done");
  });

  it("shows server error events and clears the stage spinner", () => {
    let s = reportStreamReducer(initialStreamState, { type: "start" });
    s = reportStreamReducer(s, {
      type: "event",
      event: { type: "error", data: { code: "UPSTREAM_TIMEOUT", message: "Too long", retryable: true } },
    });
    expect(s.phase).toBe("error");
    expect(s.stageMessage).toBeNull();
  });
});

describe("model fallback chain", () => {
  it("walks through several fallback models in order while they are overloaded", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const run = vi.fn(async (m: string) => {
      if (m !== "third") throw apiErr(503);
      return m;
    });
    await expect(runWithModelFallback("first", ["second", "third", "second"], run)).resolves.toBe("third");
    expect(run.mock.calls.map((c) => c[0])).toEqual(["first", "second", "third"]);
  });
});

describe("client auto-retry policy", () => {
  it("retries overloads and dropped connections, not input errors", async () => {
    const { isTransient } = await import("@/components/report/ReportExperience");
    expect(isTransient("AI_FAILED", 30)).toBe(true);
    expect(isTransient("STREAM_STALLED", undefined)).toBe(true);
    expect(isTransient("AI_FAILED", undefined)).toBe(false);
    expect(isTransient("VIDEO_UNAVAILABLE", undefined)).toBe(false);
    expect(isTransient("RATE_LIMITED", 60)).toBe(false);
  });
});
