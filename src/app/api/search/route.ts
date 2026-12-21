import { getRepositories } from "@/db/client";
import { errorResponse } from "@/lib/errors";
import { json, parseJsonBody } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { SearchRequestSchema } from "@/lib/schemas/api";
import { deepSearch } from "@/lib/search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req: Request): Promise<Response> {
  try {
    const body = await parseJsonBody(req, SearchRequestSchema);
    await enforceRateLimit("search", req);
    const repos = await getRepositories();
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(25_000)]);
    const result = await deepSearch({ query: body.query, context: body.context, signal }, { cache: repos.searchCache });
    return json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
