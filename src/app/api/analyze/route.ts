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
/** Video understanding can take minutes. 300 s is the Vercel Hobby maximum with Fluid compute. */
export const maxDuration = 300;

const HEARTBEAT_MS = 15_000;
/** Stop our own work 10 s before Vercel would, so the error is always sent and saved. */
const HARD_TIMEOUT_MS = (maxDuration - 10) * 1000;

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
      let finished = false; // a terminal `done` or `error` event has been sent
      const emit = (event: StreamEvent) => {
        if (event.type === "done" || event.type === "error") finished = true;
        write(encodeEvent(event));
      };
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
        if (err.code === "INTERNAL" || err.code === "UPSTREAM_TIMEOUT" || err.code === "AI_INVALID_OUTPUT") {
          const cause = err.cause instanceof Error ? `${err.cause.name}: ${err.cause.message}` : String(err.cause ?? err.message);
          console.error(`[analyze] ${err.code} for ${body.url}: ${cause.slice(0, 600)}`, err.cause instanceof Error ? err.cause.stack : "");
        }
        emit({ type: "error", data: err.toJSON() });
      } finally {
        // Never let a stream end without telling the client how it ended.
        if (!finished) {
          emit({
            type: "error",
            data: { code: "INTERNAL", message: "The analysis stopped unexpectedly. Please try again.", retryable: true },
          });
        }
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
