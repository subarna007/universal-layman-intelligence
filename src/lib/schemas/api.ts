import { z } from "zod";

export const AnalyzeRequestSchema = z.object({
  url: z
    .string()
    .trim()
    .min(4, "Paste a link to analyze.")
    .max(2048, "That link is too long."),
  forceRefresh: z.boolean().optional().default(false),
});
export type AnalyzeRequest = z.infer<typeof AnalyzeRequestSchema>;

export const SearchRequestSchema = z.object({
  query: z.string().trim().min(2, "Type at least two characters.").max(200, "Keep the search under 200 characters."),
  /** Optional report subject/title so answers stay on-topic. */
  context: z.string().trim().max(300).optional(),
});
export type SearchRequest = z.infer<typeof SearchRequestSchema>;

export const HistoryQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  kind: z.enum(["youtube", "web", "pdf"]).optional(),
  cursor: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type HistoryQuery = z.infer<typeof HistoryQuerySchema>;

export const HistoryItemSchema = z.object({
  reportId: z.string(),
  title: z.string(),
  normalizedUrl: z.string(),
  sourceKind: z.enum(["youtube", "web", "pdf"]),
  author: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  viewedAt: z.number().int(),
});
export type HistoryItem = z.infer<typeof HistoryItemSchema>;

export const HistoryResponseSchema = z.object({
  items: z.array(HistoryItemSchema),
  nextCursor: z.number().int().nullable(),
});
export type HistoryResponse = z.infer<typeof HistoryResponseSchema>;
