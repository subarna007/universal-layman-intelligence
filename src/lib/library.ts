import { z } from "zod";
import { LaymanReportSchema, type LaymanReport } from "@/lib/schemas/report";
import { SourceMetaSchema, type SourceMeta } from "@/lib/sse";

/**
 * Reports saved in this browser. The server cache can be wiped by a deploy (or
 * live on one serverless instance only), so the reader's own copy is what makes
 * their library and their old links dependable.
 */
const KEY = "layman:library:v1";
const MAX_ITEMS = 40;
export const LIBRARY_EVENT = "layman:library";

const EntrySchema = z.object({ savedAt: z.number(), meta: SourceMetaSchema, report: LaymanReportSchema });
export type LibraryEntry = z.infer<typeof EntrySchema>;

let cacheRaw: string | null = null;
let cache: LibraryEntry[] = [];
const EMPTY: LibraryEntry[] = [];

export function readLibrary(): LibraryEntry[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === cacheRaw) return cache;
    cacheRaw = raw;
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    cache = Array.isArray(parsed)
      ? parsed.flatMap((item) => {
          const r = EntrySchema.safeParse(item);
          return r.success ? [r.data] : [];
        })
      : [];
    return cache;
  } catch {
    return EMPTY;
  }
}

export const readLibraryOnServer = () => EMPTY;

function write(entries: LibraryEntry[]): void {
  // Storage can be full or blocked: shed the oldest entries until it fits.
  for (let n = Math.min(entries.length, MAX_ITEMS); n >= 0; n--) {
    try {
      localStorage.setItem(KEY, JSON.stringify(entries.slice(0, n)));
      break;
    } catch {
      if (n === 0) return;
    }
  }
  window.dispatchEvent(new Event(LIBRARY_EVENT));
}

export function saveToLibrary(meta: SourceMeta, report: LaymanReport): void {
  const rest = readLibrary().filter((e) => e.meta.normalizedUrl !== meta.normalizedUrl);
  write([{ savedAt: Date.now(), meta: { ...meta, cached: true }, report }, ...rest]);
}

export function removeFromLibrary(reportId: string): void {
  write(readLibrary().filter((e) => e.meta.reportId !== reportId));
}

export function subscribeLibrary(onChange: () => void): () => void {
  window.addEventListener(LIBRARY_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(LIBRARY_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}
