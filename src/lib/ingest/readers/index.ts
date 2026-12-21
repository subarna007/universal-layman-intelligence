import { allowedPorts, getEnv } from "@/lib/env";
import { LocalReader } from "./local";
import { FirecrawlReader, JinaReader } from "./remote";
import type { DocumentReader } from "./types";

export type { DocumentReader, IngestedDocument } from "./types";

/**
 * Pick the configured reader. PDFs always go through the local reader because
 * Gemini reads the raw PDF natively (tables, figures, equations) far better
 * than any Markdown conversion.
 */
export function getReader(opts: { forPdf?: boolean } = {}): DocumentReader {
  const env = getEnv();
  const ports = allowedPorts(env);
  const local = new LocalReader({ allowedPorts: ports, timeoutMs: env.FETCH_TIMEOUT_MS, maxBytes: env.FETCH_MAX_BYTES });
  if (opts.forPdf) return local;
  switch (env.READER_PROVIDER) {
    case "jina":
      return new JinaReader(ports, env.FETCH_TIMEOUT_MS, env.JINA_API_KEY);
    case "firecrawl":
      return env.FIRECRAWL_API_KEY ? new FirecrawlReader(ports, env.FETCH_TIMEOUT_MS, env.FIRECRAWL_API_KEY) : local;
    case "local":
      return local;
  }
}
