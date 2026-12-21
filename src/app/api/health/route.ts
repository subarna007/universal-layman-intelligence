import { getRepositories } from "@/db/client";
import { isGeminiConfigured } from "@/lib/ai/gemini/client";
import { getEnv } from "@/lib/env";
import { json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const env = getEnv();
  let database: "ok" | "error" = "ok";
  try {
    await getRepositories();
  } catch (e) {
    console.error("[health] database", e);
    database = "error";
  }
  const body = {
    status: database === "ok" ? "ok" : "degraded",
    database,
    ai: isGeminiConfigured() ? "configured" : "missing-key",
    searchProvider: env.SEARCH_PROVIDER,
    readerProvider: env.READER_PROVIDER,
    videoProcessing: env.VIDEO_PROCESSING,
  };
  return json(body, { status: database === "ok" ? 200 : 503 });
}
