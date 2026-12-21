import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { LaymanReport } from "@/lib/schemas/report";
import type { DeepSearchResult } from "@/lib/schemas/search";

export const SOURCE_KINDS = ["youtube", "web", "pdf"] as const;
export const REPORT_STATUSES = ["pending", "complete", "failed"] as const;
export const INGEST_MODES = ["transcript", "agentic", "static", "fallback", "text"] as const;

export const reports = sqliteTable(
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
    report: text("report", { mode: "json" }).$type<LaymanReport>(),
    schemaVersion: integer("schema_version").notNull(),
    modelId: text("model_id").notNull(),
    ingestMode: text("ingest_mode", { enum: INGEST_MODES }),
    tokensIn: integer("tokens_in"),
    tokensOut: integer("tokens_out"),
    errorCode: text("error_code"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("reports_created_idx").on(t.createdAt), index("reports_kind_idx").on(t.sourceKind)],
);

/** Per-browser history: which anonymous visitor viewed which shared report. */
export const history = sqliteTable(
  "history",
  {
    anonId: text("anon_id").notNull(),
    reportId: text("report_id")
      .notNull()
      .references(() => reports.id, { onDelete: "cascade" }),
    viewedAt: integer("viewed_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.anonId, t.reportId] }), index("history_anon_viewed_idx").on(t.anonId, t.viewedAt)],
);

export const searchCache = sqliteTable(
  "search_cache",
  {
    key: text("key").primaryKey(),
    provider: text("provider").notNull(),
    query: text("query").notNull(),
    result: text("result", { mode: "json" }).$type<DeepSearchResult>().notNull(),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [index("search_cache_expires_idx").on(t.expiresAt)],
);

export type ReportRow = typeof reports.$inferSelect;
