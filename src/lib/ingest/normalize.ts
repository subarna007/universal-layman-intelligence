import { createHash } from "node:crypto";
import { AppError } from "@/lib/errors";

export type UrlKind = "youtube" | "web";

export interface NormalizedUrl {
  kind: UrlKind;
  /** Canonical URL used as the cache identity. */
  normalizedUrl: string;
  /** sha256(normalizedUrl), hex. */
  hash: string;
  /** Parsed, canonical URL object (safe to fetch after SSRF validation). */
  url: URL;
  videoId: string | null;
  /** Start offset from `t=` / `start=` — passed to the player, never part of the cache key. */
  startSec: number | null;
}

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "youtu.be",
]);

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/** Query params that never change page content. Matched case-insensitively. */
const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "gbraid",
  "wbraid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "igshid",
  "yclid",
  "_ga",
  "_gl",
  "ref",
  "ref_src",
  "ref_url",
  "si",
  "feature",
  "pp",
  "spm",
  "s_cid",
  "cmpid",
  "share",
  "trk",
]);

function isTrackingParam(name: string): boolean {
  const n = name.toLowerCase();
  return n.startsWith("utm_") || TRACKING_PARAMS.has(n);
}

/** Parse YouTube `t`/`start` values: "90", "90s", "1m30s", "1h2m3s". */
export function parseYouTubeTime(raw: string | null): number | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (/^\d+$/.test(v)) return Number.parseInt(v, 10);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(v);
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

function parseInput(input: string): URL {
  const trimmed = input.trim();
  if (!trimmed) throw new AppError("INVALID_URL", "Paste a link to analyze.");
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new AppError("INVALID_URL", "That doesn't look like a valid link.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new AppError("BLOCKED_URL", "Only http and https links can be analyzed.");
  }
  if (url.username || url.password) {
    throw new AppError("BLOCKED_URL", "Links containing usernames or passwords are not allowed.");
  }
  if (!url.hostname) throw new AppError("INVALID_URL", "That link has no host name.");
  return url;
}

function bareHost(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
}

export function extractYouTubeId(url: URL): string | null {
  const host = bareHost(url.hostname);
  if (!YOUTUBE_HOSTS.has(host)) return null;
  const segments = url.pathname.split("/").filter(Boolean);

  let candidate: string | null | undefined = null;
  if (host === "youtu.be") {
    candidate = segments[0];
  } else if (segments[0] === "watch") {
    candidate = url.searchParams.get("v");
  } else if (segments[0] && ["shorts", "embed", "live", "v", "e"].includes(segments[0])) {
    candidate = segments[1];
  }
  return candidate && VIDEO_ID.test(candidate) ? candidate : null;
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function normalizeUrl(input: string): NormalizedUrl {
  const url = parseInput(input);
  const host = bareHost(url.hostname);

  if (YOUTUBE_HOSTS.has(host)) {
    const videoId = extractYouTubeId(url);
    if (!videoId) {
      throw new AppError(
        "INVALID_URL",
        "That YouTube link doesn't point to a single video. Paste a watch, youtu.be or Shorts link.",
      );
    }
    const startSec = parseYouTubeTime(url.searchParams.get("t") ?? url.searchParams.get("start"));
    const canonical = new URL(`https://youtube.com/watch?v=${videoId}`);
    const normalizedUrl = canonical.toString();
    return { kind: "youtube", normalizedUrl, hash: sha256Hex(normalizedUrl), url: canonical, videoId, startSec };
  }

  const canonical = new URL(url.toString());
  canonical.hash = "";
  if (
    (canonical.protocol === "https:" && canonical.port === "443") ||
    (canonical.protocol === "http:" && canonical.port === "80")
  ) {
    canonical.port = "";
  }
  const kept = [...canonical.searchParams.entries()]
    .filter(([k]) => !isTrackingParam(k))
    .sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
  canonical.search = "";
  for (const [k, v] of kept) canonical.searchParams.append(k, v);
  if (canonical.pathname.length > 1 && canonical.pathname.endsWith("/")) {
    canonical.pathname = canonical.pathname.replace(/\/+$/, "");
  }

  // Some sites only answer on www., so fetch the host as given and drop www.
  // from the cache identity alone.
  const normalizedUrl = canonical.toString();
  const identity = new URL(normalizedUrl);
  identity.hostname = host;
  return { kind: "web", normalizedUrl, hash: sha256Hex(identity.toString()), url: canonical, videoId: null, startSec: null };
}
