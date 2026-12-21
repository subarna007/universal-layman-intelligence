import { and, desc, eq, lt, ne, or, sql, type SQL } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import type { HistoryQuery } from "@/lib/schemas/api";
import {
  escapeLike,
  isFreshPending,
  PENDING_STALE_MS,
  type ClaimInput,
  type ClaimResult,
  type CompleteInput,
  type Repositories,
  type StoredReport,
} from "./repository";
import * as schema from "./schema.sqlite";

type Db = LibSQLDatabase<typeof schema>;
const { reports, history, searchCache } = schema;

export function createLibsqlRepositories(db: Db): Repositories {
  const getByHash = async (urlHash: string): Promise<StoredReport | null> =>
    (await db.select().from(reports).where(eq(reports.urlHash, urlHash)).limit(1))[0] ?? null;

  const takeOver = async (input: ClaimInput) =>
    db
      .update(reports)
      .set({
        status: "pending",
        originalUrl: input.originalUrl,
        modelId: input.modelId,
        errorCode: null,
        updatedAt: input.now,
      })
      .where(
        and(
          eq(reports.urlHash, input.urlHash),
          or(ne(reports.status, "pending"), lt(reports.updatedAt, input.now - PENDING_STALE_MS)),
        ),
      )
      .returning({ id: reports.id, report: reports.report });

  return {
    reports: {
      getByHash,
      async getById(id) {
        return (await db.select().from(reports).where(eq(reports.id, id)).limit(1))[0] ?? null;
      },

      async claim(input): Promise<ClaimResult> {
        for (let attempt = 0; attempt < 2; attempt++) {
          const inserted = await db
            .insert(reports)
            .values({
              id: input.newId,
              urlHash: input.urlHash,
              normalizedUrl: input.normalizedUrl,
              originalUrl: input.originalUrl,
              sourceKind: input.sourceKind,
              title: input.title,
              status: "pending",
              schemaVersion: input.schemaVersion,
              modelId: input.modelId,
              createdAt: input.now,
              updatedAt: input.now,
            })
            .onConflictDoNothing({ target: reports.urlHash })
            .returning({ id: reports.id });
          if (inserted[0]) return { outcome: "claimed", id: inserted[0].id, hadPreviousReport: false };

          const updated = await takeOver(input);
          if (updated[0]) return { outcome: "claimed", id: updated[0].id, hadPreviousReport: updated[0].report !== null };

          const existing = await getByHash(input.urlHash);
          if (existing && isFreshPending(existing, input.now)) {
            const retryAfterSec = Math.max(5, Math.ceil((existing.updatedAt + PENDING_STALE_MS - input.now) / 1000));
            return { outcome: "busy", id: existing.id, retryAfterSec: Math.min(retryAfterSec, 30) };
          }
          // Row vanished or changed between statements: loop once more.
        }
        throw new Error("Could not claim report row after retries");
      },

      async touch(id, now) {
        await db.update(reports).set({ updatedAt: now }).where(and(eq(reports.id, id), eq(reports.status, "pending")));
      },

      async complete(input: CompleteInput) {
        await db
          .update(reports)
          .set({
            status: "complete",
            report: input.report,
            schemaVersion: input.report.schemaVersion,
            sourceKind: input.sourceKind,
            title: input.title,
            author: input.author,
            thumbnailUrl: input.thumbnailUrl,
            durationSec: input.durationSec,
            ingestMode: input.ingestMode,
            modelId: input.modelId,
            tokensIn: input.tokensIn,
            tokensOut: input.tokensOut,
            errorCode: null,
            updatedAt: input.now,
          })
          .where(eq(reports.id, input.id));
      },

      async fail(id, errorCode, now) {
        await db
          .update(reports)
          .set({
            status: sql`CASE WHEN ${reports.report} IS NULL THEN 'failed' ELSE 'complete' END`,
            errorCode,
            updatedAt: now,
          })
          .where(eq(reports.id, id));
      },

      async recordView(anonId, reportId, now) {
        await db
          .insert(history)
          .values({ anonId, reportId, viewedAt: now })
          .onConflictDoUpdate({ target: [history.anonId, history.reportId], set: { viewedAt: now } });
      },

      async listHistory(anonId: string, q: HistoryQuery) {
        const filters: SQL[] = [eq(history.anonId, anonId), eq(reports.status, "complete")];
        if (q.kind) filters.push(eq(reports.sourceKind, q.kind));
        if (q.cursor) filters.push(lt(history.viewedAt, q.cursor));
        if (q.q) {
          const like = `%${escapeLike(q.q.toLowerCase())}%`;
          filters.push(
            sql`(lower(${reports.title}) LIKE ${like} ESCAPE '\\' OR lower(${reports.normalizedUrl}) LIKE ${like} ESCAPE '\\')`,
          );
        }
        const rows = await db
          .select({
            reportId: reports.id,
            title: reports.title,
            normalizedUrl: reports.normalizedUrl,
            sourceKind: reports.sourceKind,
            author: reports.author,
            thumbnailUrl: reports.thumbnailUrl,
            viewedAt: history.viewedAt,
          })
          .from(history)
          .innerJoin(reports, eq(history.reportId, reports.id))
          .where(and(...filters))
          .orderBy(desc(history.viewedAt))
          .limit(q.limit + 1);
        const items = rows.slice(0, q.limit);
        const last = items.at(-1);
        return { items, nextCursor: rows.length > q.limit && last ? last.viewedAt : null };
      },
    },

    searchCache: {
      async get(key, now) {
        const row = (await db.select().from(searchCache).where(eq(searchCache.key, key)).limit(1))[0];
        return row && row.expiresAt > now ? row.result : null;
      },
      async set(key, provider, query, result, now, ttlMs) {
        await db
          .insert(searchCache)
          .values({ key, provider, query, result, createdAt: now, expiresAt: now + ttlMs })
          .onConflictDoUpdate({ target: searchCache.key, set: { result, provider, createdAt: now, expiresAt: now + ttlMs } });
      },
      async purgeExpired(now) {
        await db.delete(searchCache).where(lt(searchCache.expiresAt, now));
      },
    },
  };
}
