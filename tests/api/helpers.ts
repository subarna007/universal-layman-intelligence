import { SseParser, type StreamEvent } from "@/lib/sse";

export function jsonRequest(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

export async function readSse(res: Response): Promise<{ events: StreamEvent[]; raw: string }> {
  const raw = await res.text();
  return { events: new SseParser().push(raw), raw };
}

export function oembedFetch(opts: { status?: number; title?: string } = {}) {
  return async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith("https://www.youtube.com/oembed")) {
      if (opts.status && opts.status !== 200) return new Response("nope", { status: opts.status });
      return Response.json({ title: opts.title ?? "How AI Reasoning Works", author_name: "Explainer Channel" });
    }
    throw new Error(`Unexpected fetch in test: ${url}`);
  };
}
