import type { HistoryItem, HistoryQuery } from "@/lib/schemas/api";
import type { LaymanReport } from "@/lib/schemas/report";
import type { DeepSearchResult } from "@/lib/schemas/search";

export type SourceKind = "youtube" | "web" | "pdf";
export type ReportStatus = "pending" | "complete" | "failed";
export type IngestMode = "transcript" | "agentic" | "static" | "fallback" | "text";

/** A `pending` row older than this is treated as abandoned (crashed request). */
export const PENDING_STALE_MS = 3 * 60 * 1000;

export interface StoredReport {
  id: string;
  urlHash: string;
  normalizedUrl: string;
  originalUrl: string;
  sourceKind: SourceKind;
  title: string;
  author: string | null;
  thumbnailUrl: string | null;
  durationSec: number | null;
  status: ReportStatus;
  report: LaymanReport | null;
  schemaVersion: number;
  modelId: string;
  ingestMode: IngestMode | null;
  tokensIn: number | null;
  tokensOut: number | null;
  errorCode: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ClaimInput {
  newId: string;
  urlHash: string;
  normalizedUrl: string;
  originalUrl: string;
  sourceKind: SourceKind;
  title: string;
  modelId: string;
  schemaVersion: number;
  now: number;
}

export type ClaimResult =
  | { outcome: "claimed"; id: string; hadPreviousReport: boolean }
  /** Another request is actively generating this URL. */
  | { outcome: "busy"; id: string; retryAfterSec: number };

export interface CompleteInput {
  id: string;
  report: LaymanReport;
  sourceKind: SourceKind;
  title: string;
  author: string | null;
  thumbnailUrl: string | null;
  durationSec: number | null;
  ingestMode: IngestMode;
  modelId: string;
  tokensIn: number | null;
  tokensOut: number | null;
  now: number;
}

export interface ReportRepository {
  getByHash(urlHash: string): Promise<StoredReport | null>;
  getById(id: string): Promise<StoredReport | null>;
  /**
   * Atomically take ownership of generating a URL. Succeeds when the row is
   * missing, failed, complete (refresh / outdated schema) or a stale pending
   * row; returns `busy` when a fresh pending row exists.
   */
  claim(input: ClaimInput): Promise<ClaimResult>;
  /** Keep a long-running claim alive. */
  touch(id: string, now: number): Promise<void>;
  complete(input: CompleteInput): Promise<void>;
  /** Restores a previous complete report if one exists, otherwise marks failed. */
  fail(id: string, errorCode: string, now: number): Promise<void>;
  recordView(anonId: string, reportId: string, now: number): Promise<void>;
  listHistory(anonId: string, query: HistoryQuery): Promise<{ items: HistoryItem[]; nextCursor: number | null }>;
}

export interface SearchCacheRepository {
  get(key: string, now: number): Promise<DeepSearchResult | null>;
  set(key: string, provider: string, query: string, result: DeepSearchResult, now: number, ttlMs: number): Promise<void>;
  purgeExpired(now: number): Promise<void>;
}

export interface Repositories {
  reports: ReportRepository;
  searchCache: SearchCacheRepository;
}

/** Shared cache-validity rule so both dialects agree. */
export function isServableCacheHit(
  row: StoredReport | null,
  schemaVersion: number,
): row is StoredReport & { report: LaymanReport } {
  return !!row && row.status === "complete" && row.report !== null && row.schemaVersion === schemaVersion;
}

export function isFreshPending(row: Pick<StoredReport, "status" | "updatedAt">, now: number): boolean {
  return row.status === "pending" && now - row.updatedAt < PENDING_STALE_MS;
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}
