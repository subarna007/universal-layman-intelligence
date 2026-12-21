import { z } from "zod";
import { AppError } from "@/lib/errors";

export interface YouTubeMeta {
  videoId: string;
  title: string;
  author: string | null;
  thumbnailUrl: string;
  durationSec: number | null;
  description: string | null;
  /** True when the Data API reports captions exist. */
  hasCaptions: boolean | null;
}

const OEmbed = z.object({
  title: z.string(),
  author_name: z.string().optional(),
  thumbnail_url: z.string().optional(),
});

const DataApi = z.object({
  items: z.array(
    z.object({
      snippet: z.object({ title: z.string(), channelTitle: z.string().optional(), description: z.string().optional() }),
      contentDetails: z.object({ duration: z.string(), caption: z.string().optional() }),
      status: z.object({ privacyStatus: z.string().optional(), embeddable: z.boolean().optional() }).optional(),
    }),
  ),
});

/** ISO-8601 duration (PT1H2M3S) → seconds. */
export function parseIsoDuration(iso: string): number | null {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(iso);
  if (!m) return null;
  const [, d, h, min, s] = m;
  return Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(min ?? 0) * 60 + Math.floor(Number(s ?? 0));
}

/**
 * Metadata for a public video. oEmbed needs no key and doubles as an
 * availability check (401 = private, 404 = missing). The Data API, when a key
 * is set, adds duration and description.
 */
export async function fetchYouTubeMeta(
  videoId: string,
  opts: { apiKey?: string; signal: AbortSignal; fetchImpl?: typeof fetch },
): Promise<YouTubeMeta> {
  const f = opts.fetchImpl ?? fetch;
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const signal = AbortSignal.any([opts.signal, AbortSignal.timeout(8_000)]);

  const oembedRes = await f(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watchUrl)}`, {
    signal,
  }).catch((e: unknown) => {
    throw new AppError("UPSTREAM_FETCH_FAILED", "Couldn't reach YouTube.", { cause: e });
  });
  if (oembedRes.status === 401 || oembedRes.status === 403) {
    throw new AppError("VIDEO_UNAVAILABLE", "That video is private or restricted, so it can't be analyzed.");
  }
  if (oembedRes.status === 404 || oembedRes.status === 400) {
    throw new AppError("VIDEO_UNAVAILABLE", "That video doesn't exist or has been removed.");
  }
  if (!oembedRes.ok) throw new AppError("UPSTREAM_FETCH_FAILED", `YouTube responded with an error (${oembedRes.status}).`);
  const oembed = OEmbed.safeParse(await oembedRes.json());
  if (!oembed.success) throw new AppError("UPSTREAM_FETCH_FAILED", "YouTube returned unexpected video details.");

  const meta: YouTubeMeta = {
    videoId,
    title: oembed.data.title,
    author: oembed.data.author_name ?? null,
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    durationSec: null,
    description: null,
    hasCaptions: null,
  };

  if (opts.apiKey) {
    try {
      const url = new URL("https://www.googleapis.com/youtube/v3/videos");
      url.searchParams.set("part", "snippet,contentDetails,status");
      url.searchParams.set("id", videoId);
      url.searchParams.set("key", opts.apiKey);
      const res = await f(url, { signal });
      if (res.ok) {
        const data = DataApi.safeParse(await res.json());
        const item = data.success ? data.data.items[0] : undefined;
        if (item) {
          meta.durationSec = parseIsoDuration(item.contentDetails.duration);
          meta.description = item.snippet.description?.slice(0, 5000) ?? null;
          meta.hasCaptions = item.contentDetails.caption === "true";
          meta.author = item.snippet.channelTitle ?? meta.author;
        }
      }
    } catch (e) {
      // Data API enrichment is optional; oEmbed already proved availability.
      if (opts.signal.aborted) throw e;
    }
  }
  return meta;
}
