import { z } from "zod";
import { abortableSleep } from "@/lib/retry";
import { formatTimestamp } from "@/lib/schemas/report";

/**
 * Transcript-first fast path for YouTube.
 *
 * Captions turn a video into a few thousand words of timestamped text, which
 * Gemini summarises in seconds as a plain text call (far faster and far less
 * likely to hit 503s than native video ingestion). Sources, in order:
 *   1. Supadata (optional SUPADATA_API_KEY / TRANSCRIPT_API_KEY): reliable from
 *      cloud servers.
 *   2. YouTube's own caption tracks via the Innertube player API: free, but
 *      YouTube sometimes refuses datacenter IPs, so it is best-effort.
 * Every step is bounded; any failure returns null and the caller falls back to
 * Gemini watching the video.
 */

export interface TranscriptSegment {
  startSec: number;
  text: string;
}

export interface Transcript {
  source: "supadata" | "youtube";
  lang: string | null;
  segments: TranscriptSegment[];
}

const MIN_WORDS = 40;
const MAX_TRANSCRIPT_CHARS = 60_000;

/* ----------------------------- formatting ------------------------------ */

/** Decode the few HTML entities caption tracks commonly contain. */
function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)));
}

function clean(text: string): string {
  return decodeEntities(text).replace(/\[(music|applause|laughter)\]/gi, "").replace(/\s+/g, " ").trim();
}

/** Merge short caption lines into ~20 s blocks: fewer tokens, timestamps kept. */
export function mergeSegments(segments: TranscriptSegment[], blockSec = 20): TranscriptSegment[] {
  const out: TranscriptSegment[] = [];
  for (const seg of segments) {
    const text = clean(seg.text);
    if (!text) continue;
    const last = out.at(-1);
    if (last && seg.startSec - last.startSec < blockSec) last.text = `${last.text} ${text}`;
    else out.push({ startSec: Math.max(0, Math.floor(seg.startSec)), text });
  }
  return out;
}

/** "[MM:SS] text" lines, capped in length for the model. */
export function formatTranscript(t: Transcript): string {
  const lines: string[] = [];
  let size = 0;
  for (const seg of mergeSegments(t.segments)) {
    const line = `[${formatTimestamp(seg.startSec)}] ${seg.text}`;
    if (size + line.length > MAX_TRANSCRIPT_CHARS) {
      lines.push("[…transcript truncated for length…]");
      break;
    }
    lines.push(line);
    size += line.length + 1;
  }
  return lines.join("\n");
}

export function isUsableTranscript(t: Transcript | null): t is Transcript {
  if (!t || t.segments.length === 0) return false;
  const words = t.segments.reduce((n, s) => n + s.text.split(/\s+/).filter(Boolean).length, 0);
  return words >= MIN_WORDS;
}

/* ------------------------------ Supadata ------------------------------- */

const SupadataContent = z.object({
  content: z.array(z.object({ text: z.string(), offset: z.number(), duration: z.number().optional() })),
  lang: z.string().optional(),
});
const SupadataJob = z.object({ jobId: z.string() });
const SupadataJobStatus = z.object({ status: z.string() }).passthrough();

async function fromSupadata(videoId: string, apiKey: string, signal: AbortSignal, f: typeof fetch): Promise<Transcript | null> {
  const url = new URL("https://api.supadata.ai/v1/transcript");
  url.searchParams.set("url", `https://www.youtube.com/watch?v=${videoId}`);
  url.searchParams.set("text", "false");
  url.searchParams.set("mode", "native"); // existing captions only: fast, no AI transcription wait
  const headers = { "x-api-key": apiKey };

  const res = await f(url, { headers, signal });
  let body: unknown = await res.json().catch(() => null);

  if (res.status === 202) {
    const job = SupadataJob.safeParse(body);
    if (!job.success) return null;
    // Long videos are returned as jobs; poll briefly within the overall budget.
    for (;;) {
      await abortableSleep(800, signal);
      const poll = await f(`https://api.supadata.ai/v1/transcript/${encodeURIComponent(job.data.jobId)}`, { headers, signal });
      body = await poll.json().catch(() => null);
      const status = SupadataJobStatus.safeParse(body);
      if (!poll.ok || !status.success || status.data.status === "failed") return null;
      if (status.data.status === "completed") break;
    }
  } else if (!res.ok) {
    return null;
  }

  const parsed = SupadataContent.safeParse(body);
  if (!parsed.success) return null;
  return {
    source: "supadata",
    lang: parsed.data.lang ?? null,
    segments: parsed.data.content.map((c) => ({ startSec: c.offset / 1000, text: c.text })),
  };
}

/* ------------------------- YouTube (Innertube) ------------------------- */

const INNERTUBE_CLIENT = {
  clientName: "ANDROID",
  clientVersion: "20.10.38",
  androidSdkVersion: 30,
  hl: "en",
};

const PlayerResponse = z.object({
  captions: z
    .object({
      playerCaptionsTracklistRenderer: z
        .object({
          captionTracks: z
            .array(z.object({ baseUrl: z.string(), languageCode: z.string(), kind: z.string().optional() }))
            .optional(),
        })
        .optional(),
    })
    .optional(),
});

const Json3 = z.object({
  events: z
    .array(
      z.object({
        tStartMs: z.number().optional(),
        segs: z.array(z.object({ utf8: z.string().optional() })).optional(),
      }),
    )
    .default([]),
});

/** Prefer human English captions, then auto English, then anything. */
export function pickTrack<T extends { languageCode: string; kind?: string }>(tracks: T[]): T | undefined {
  const en = (t: T) => t.languageCode.toLowerCase().startsWith("en");
  return (
    tracks.find((t) => en(t) && t.kind !== "asr") ?? tracks.find((t) => en(t)) ?? tracks.find((t) => t.kind !== "asr") ?? tracks[0]
  );
}

async function fromYouTube(videoId: string, signal: AbortSignal, f: typeof fetch): Promise<Transcript | null> {
  const playerRes = await f("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
    method: "POST",
    signal,
    headers: {
      "content-type": "application/json",
      "user-agent": "com.google.android.youtube/20.10.38 (Linux; U; Android 11) gzip",
    },
    body: JSON.stringify({ context: { client: INNERTUBE_CLIENT }, videoId }),
  });
  if (!playerRes.ok) {
    console.warn(`[captions] YouTube answered ${playerRes.status} for ${videoId}`);
    return null;
  }
  const raw: unknown = await playerRes.json().catch(() => null);
  const player = PlayerResponse.safeParse(raw);
  const why = (raw as { playabilityStatus?: { status?: string; reason?: string } } | null)?.playabilityStatus;
  if (why?.status && why.status !== "OK") console.warn(`[captions] YouTube refused ${videoId}: ${why.status} ${why.reason ?? ""}`);
  const tracks = player.success ? (player.data.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []) : [];
  const track = pickTrack(tracks);
  if (!track) return null;

  const trackUrl = new URL(track.baseUrl);
  if (trackUrl.hostname !== "www.youtube.com" && !trackUrl.hostname.endsWith(".youtube.com")) return null;
  trackUrl.searchParams.set("fmt", "json3");
  const capRes = await f(trackUrl, { signal });
  if (!capRes.ok) return null;
  const caps = Json3.safeParse(await capRes.json().catch(() => null));
  if (!caps.success) return null;

  const segments = caps.data.events
    .filter((e) => e.segs && e.tStartMs !== undefined)
    .map((e) => ({ startSec: (e.tStartMs ?? 0) / 1000, text: (e.segs ?? []).map((s) => s.utf8 ?? "").join("") }))
    .filter((s) => s.text.trim().length > 0);
  return { source: "youtube", lang: track.languageCode, segments };
}

/* -------------------------------- entry -------------------------------- */

export async function fetchTranscript(
  videoId: string,
  opts: { apiKey?: string; signal: AbortSignal; budgetMs?: number; fetchImpl?: typeof fetch },
): Promise<Transcript | null> {
  const f = opts.fetchImpl ?? fetch;
  const signal = AbortSignal.any([opts.signal, AbortSignal.timeout(opts.budgetMs ?? 6_000)]);
  const attempts: (() => Promise<Transcript | null>)[] = [];
  if (opts.apiKey) attempts.push(() => fromSupadata(videoId, opts.apiKey!, signal, f));
  attempts.push(() => fromYouTube(videoId, signal, f));

  for (const attempt of attempts) {
    if (signal.aborted) break;
    try {
      const t = await attempt();
      if (isUsableTranscript(t)) return t;
    } catch (e) {
      if (opts.signal.aborted) throw e;
      // Timeouts, blocks and format changes all mean "no transcript": fall through.
    }
  }
  return null;
}
