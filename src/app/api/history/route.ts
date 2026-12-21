import { z } from "zod";
import { getRepositories } from "@/db/client";
import { getOrCreateAnonId, readAnonId } from "@/lib/anon";
import { AppError, errorResponse } from "@/lib/errors";
import { json, parseJsonBody } from "@/lib/http";
import { HistoryQuerySchema, type HistoryResponse } from "@/lib/schemas/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** List this browser's history. Report contents are shared; history is per anonymous cookie. */
export async function GET(req: Request): Promise<Response> {
  try {
    const params = Object.fromEntries(new URL(req.url).searchParams.entries());
    const parsed = HistoryQuerySchema.safeParse(params);
    if (!parsed.success) throw new AppError("INVALID_INPUT", parsed.error.issues[0]?.message ?? "Invalid query.");
    const anonId = readAnonId(req);
    if (!anonId) return json({ items: [], nextCursor: null } satisfies HistoryResponse);
    const repos = await getRepositories();
    const page = await repos.reports.listHistory(anonId, parsed.data);
    return json(page satisfies HistoryResponse);
  } catch (e) {
    return errorResponse(e);
  }
}

const RecordViewSchema = z.object({ reportId: z.string().regex(/^[A-Za-z0-9_-]{6,32}$/) });

/** Record that this browser opened a report via a shared link. */
export async function POST(req: Request): Promise<Response> {
  try {
    const { reportId } = await parseJsonBody(req, RecordViewSchema);
    const repos = await getRepositories();
    const row = await repos.reports.getById(reportId);
    if (!row || row.status !== "complete") throw new AppError("NOT_FOUND", "That report doesn't exist.");
    const { anonId, setCookie } = getOrCreateAnonId(req);
    await repos.reports.recordView(anonId, reportId, Date.now());
    return json({ ok: true }, setCookie ? { headers: { "set-cookie": setCookie } } : {});
  } catch (e) {
    return errorResponse(e);
  }
}
