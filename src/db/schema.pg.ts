import { bigint, index, integer, jsonb, pgTable, primaryKey, text } from "drizzle-orm/pg-core";
import type { LaymanReport } from "@/lib/schemas/report";
import type { DeepSearchResult } from "@/lib/schemas/search";
import { INGEST_MODES, REPORT_STATUSES, SOURCE_KINDS } from "./schema.sqlite";

/** PostgreSQL mirror of schema.sqlite.ts. Keep both files in lock-step. */
export const reports = pgTable(
  "reports",
  {
    id: text("id").primaryKey(),
    urlHash: text("url_hash").notNull().unique(),
    normalizedUrl: text("normalized_url").notNull(),
    originalUrl: text("original_url").notNull(),
    sourceKind: text("source_kind", { enum: SOURCE_KINDS }).notNull(),
    title: text("title").notNull(),
    author: text("author"),
    thumbnailUrl: text("thumbnail_url"),
    durationSec: integer("duration_sec"),
    status: text("status", { enum: REPORT_STATUSES }).notNull(),
    report: jsonb("report").$type<LaymanReport>(),
    schemaVersion: integer("schema_version").notNull(),
    modelId: text("model_id").notNull(),
    ingestMode: text("ingest_mode", { enum: INGEST_MODES }),
    tokensIn: integer("tokens_in"),
    tokensOut: integer("tokens_out"),
    errorCode: text("error_code"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (t) => [index("reports_created_idx").on(t.createdAt), index("reports_kind_idx").on(t.sourceKind)],
);

export const history = pgTable(
  "history",
  {
    anonId: text("anon_id").notNull(),
    reportId: text("report_id")
      .notNull()
      .references(() => reports.id, { onDelete: "cascade" }),
    viewedAt: bigint("viewed_at", { mode: "number" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.anonId, t.reportId] }), index("history_anon_viewed_idx").on(t.anonId, t.viewedAt)],
);

export const searchCache = pgTable(
  "search_cache",
  {
    key: text("key").primaryKey(),
    provider: text("provider").notNull(),
    query: text("query").notNull(),
    result: jsonb("result").$type<DeepSearchResult>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
  },
  (t) => [index("search_cache_expires_idx").on(t.expiresAt)],
);
