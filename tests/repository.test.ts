import { beforeEach, describe, expect, it } from "vitest";
import { isServableCacheHit, PENDING_STALE_MS, type ClaimInput, type Repositories } from "@/db/repository";
import { REPORT_SCHEMA_VERSION } from "@/lib/schemas/report";
import { memoryRepos } from "./db";
import { reportFixture } from "./fixtures";

const T0 = 1_750_000_000_000;
const claimInput = (overrides: Partial<ClaimInput> = {}): ClaimInput => ({
  newId: "report00001",
  urlHash: "hash-a",
  normalizedUrl: "https://example.com/a",
  originalUrl: "https://example.com/a?utm_source=x",
  sourceKind: "web",
  title: "A",
  modelId: "m",
  schemaVersion: REPORT_SCHEMA_VERSION,
  now: T0,
  ...overrides,
});

const completeInput = (id: string, now: number) => ({
  id,
  report: reportFixture,
  sourceKind: "web" as const,
  title: "A title",
  author: "Author",
  thumbnailUrl: null,
  durationSec: null,
  ingestMode: "text" as const,
  modelId: "m",
  tokensIn: 10,
  tokensOut: 5,
  now,
});

let repos: Repositories;
beforeEach(async () => {
  repos = await memoryRepos();
});

describe("report claiming", () => {
  it("claims a new URL, then reports busy to a concurrent request", async () => {
    const first = await repos.reports.claim(claimInput());
    expect(first).toEqual({ outcome: "claimed", id: "report00001", hadPreviousReport: false });

    const second = await repos.reports.claim(claimInput({ newId: "report00002", now: T0 + 10_000 }));
    expect(second.outcome).toBe("busy");
    if (second.outcome === "busy") {
      expect(second.id).toBe("report00001");
      expect(second.retryAfterSec).toBeGreaterThan(0);
    }
  });

  it("treats a pending row older than 3 minutes as abandoned and takes it over", async () => {
    await repos.reports.claim(claimInput());
    const justBefore = await repos.reports.claim(claimInput({ newId: "x2", now: T0 + PENDING_STALE_MS - 1 }));
    expect(justBefore.outcome).toBe("busy");

    const after = await repos.reports.claim(claimInput({ newId: "x3", now: T0 + PENDING_STALE_MS + 1 }));
    expect(after).toEqual({ outcome: "claimed", id: "report00001", hadPreviousReport: false });
    const row = await repos.reports.getById("report00001");
    expect(row?.status).toBe("pending");
    expect(row?.updatedAt).toBe(T0 + PENDING_STALE_MS + 1);
  });

  it("touch() keeps a live claim fresh", async () => {
    await repos.reports.claim(claimInput());
    await repos.reports.touch("report00001", T0 + 150_000);
    const r = await repos.reports.claim(claimInput({ newId: "x", now: T0 + PENDING_STALE_MS + 1 }));
    expect(r.outcome).toBe("busy");
  });

  it("completes, serves as a cache hit, and allows a forced re-claim keeping the same id", async () => {
    await repos.reports.claim(claimInput());
    await repos.reports.complete(completeInput("report00001", T0 + 1000));
    const row = await repos.reports.getByHash("hash-a");
    expect(isServableCacheHit(row, REPORT_SCHEMA_VERSION)).toBe(true);
    expect(row?.report).toEqual(reportFixture);
    expect(isServableCacheHit(row, REPORT_SCHEMA_VERSION + 1)).toBe(false);

    const refresh = await repos.reports.claim(claimInput({ newId: "new-id", now: T0 + 5000 }));
    expect(refresh).toEqual({ outcome: "claimed", id: "report00001", hadPreviousReport: true });
  });

  it("fail() restores a previous report on a failed refresh, otherwise marks failed", async () => {
    await repos.reports.claim(claimInput());
    await repos.reports.fail("report00001", "AI_FAILED", T0 + 100);
    expect((await repos.reports.getById("report00001"))?.status).toBe("failed");

    await repos.reports.claim(claimInput({ now: T0 + 200 })); // failed rows are re-claimable immediately
    await repos.reports.complete(completeInput("report00001", T0 + 300));
    await repos.reports.claim(claimInput({ now: T0 + 400 }));
    await repos.reports.fail("report00001", "AI_FAILED", T0 + 500);
    const row = await repos.reports.getById("report00001");
    expect(row?.status).toBe("complete");
    expect(row?.errorCode).toBe("AI_FAILED");
    expect(row?.report).toEqual(reportFixture);
  });
});

describe("history (per anonymous browser)", () => {
  it("is isolated per browser, ordered by last view, filterable and paginated", async () => {
    for (const [i, kind] of (["web", "youtube", "pdf"] as const).entries()) {
      const id = `report0000${i}`;
      await repos.reports.claim(claimInput({ newId: id, urlHash: `h${i}`, normalizedUrl: `https://ex.com/${i}`, sourceKind: kind }));
      await repos.reports.complete({ ...completeInput(id, T0), sourceKind: kind, title: `Title ${i} ${kind}` });
      await repos.reports.recordView("anon-alice-0000000000000", id, T0 + i * 1000);
    }
    await repos.reports.recordView("anon-bob-00000000000000000", "report00000", T0);

    const all = await repos.reports.listHistory("anon-alice-0000000000000", { limit: 30 });
    expect(all.items.map((i) => i.reportId)).toEqual(["report00002", "report00001", "report00000"]);
    expect((await repos.reports.listHistory("anon-bob-00000000000000000", { limit: 30 })).items).toHaveLength(1);

    expect((await repos.reports.listHistory("anon-alice-0000000000000", { limit: 30, kind: "youtube" })).items).toHaveLength(1);
    expect((await repos.reports.listHistory("anon-alice-0000000000000", { limit: 30, q: "TITLE 2" })).items[0]?.reportId).toBe("report00002");
    expect((await repos.reports.listHistory("anon-alice-0000000000000", { limit: 30, q: "100%" })).items).toHaveLength(0);

    const page1 = await repos.reports.listHistory("anon-alice-0000000000000", { limit: 2 });
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await repos.reports.listHistory("anon-alice-0000000000000", { limit: 2, cursor: page1.nextCursor! });
    expect(page2.items.map((i) => i.reportId)).toEqual(["report00000"]);
    expect(page2.nextCursor).toBeNull();

    // Re-viewing moves an item to the top instead of duplicating it.
    await repos.reports.recordView("anon-alice-0000000000000", "report00000", T0 + 10_000);
    const again = await repos.reports.listHistory("anon-alice-0000000000000", { limit: 30 });
    expect(again.items.map((i) => i.reportId)).toEqual(["report00000", "report00002", "report00001"]);
  });

  it("hides reports that never completed", async () => {
    await repos.reports.claim(claimInput());
    await repos.reports.recordView("anon-alice-0000000000000", "report00001", T0);
    expect((await repos.reports.listHistory("anon-alice-0000000000000", { limit: 30 })).items).toHaveLength(0);
  });
});

describe("search cache", () => {
  it("stores, expires and purges", async () => {
    const result = {
      query: "q",
      answer: "a",
      sources: [],
      googleUrl: "https://www.google.com/search?q=q",
      relatedLinks: [],
      provider: "gemini" as const,
      cached: false,
    };
    await repos.searchCache.set("k", "gemini", "q", result, T0, 1000);
    expect(await repos.searchCache.get("k", T0 + 500)).toEqual(result);
    expect(await repos.searchCache.get("k", T0 + 1500)).toBeNull();
    await repos.searchCache.purgeExpired(T0 + 2000);
    expect(await repos.searchCache.get("k", T0)).toBeNull();
  });
});
