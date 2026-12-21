import { getRepositories } from "@/db/client";
import { isGeminiConfigured } from "@/lib/ai/gemini/client";
import { getAIProvider } from "@/lib/ai/gemini/provider";
import { runAnalysis } from "@/lib/analyze";
import { getOrCreateAnonId } from "@/lib/anon";
import { AppError, errorResponse, toAppError } from "@/lib/errors";
import { parseJsonBody } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { AnalyzeRequestSchema } from "@/lib/schemas/api";
import { encodeComment, encodeEvent, type StreamEvent } from "@/lib/sse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Long videos can take a while; Vercel Fluid / Pro honours this. */
export const maxDuration = 120;

const HEARTBEAT_MS = 15_000;
/** Leave headroom under maxDuration to persist the failure and close cleanly. */
const HARD_TIMEOUT_MS = (maxDuration - 6) * 1000;

export async function POST(req: Request): Promise<Response> {
  let body;
  try {
    body = await parseJsonBody(req, AnalyzeRequestSchema);
  } catch (e) {
    return errorResponse(e);
  }

  const { anonId, setCookie } = getOrCreateAnonId(req);
  const controller = new AbortController();
  const signal = AbortSignal.any([req.signal, controller.signal, AbortSignal.timeout(HARD_TIMEOUT_MS)]);

  const stream = new ReadableStream<Uint8Array>({
    async start(sink) {
      let closed = false;
      const write = (chunk: Uint8Array) => {
        if (closed) return;
        try {
          sink.enqueue(chunk);
        } catch {
          closed = true;
        }
      };
      const emit = (event: StreamEvent) => write(encodeEvent(event));
      write(encodeComment("stream-open"));
      const heartbeat = setInterval(() => write(encodeComment("heartbeat")), HEARTBEAT_MS);

      try {
        const repos = await getRepositories();
        await runAnalysis(
          { rawUrl: body.url, forceRefresh: body.forceRefresh, anonId, emit, signal },
          {
            repos,
            ai: getAIProvider(),
            beforeGenerate: async () => {
              if (!isGeminiConfigured()) {
                throw new AppError("AI_NOT_CONFIGURED", "The AI engine isn't configured. Set GEMINI_API_KEY on the server.");
              }
              await enforceRateLimit("analyze", req);
            },
          },
        );
      } catch (e) {
        const err = toAppError(e);
        if (err.code === "INTERNAL") console.error("[analyze]", err.cause ?? err);
        emit({ type: "error", data: err.toJSON() });
      } finally {
        clearInterval(heartbeat);
        closed = true;
        try {
          sink.close();
        } catch {
          // already closed by a client disconnect
        }
      }
    },
    cancel() {
      controller.abort();
    },
  });

  const headers = new Headers({
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  if (setCookie) headers.append("set-cookie", setCookie);
  return new Response(stream, { status: 200, headers });
}
