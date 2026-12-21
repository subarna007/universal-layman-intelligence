import { z } from "zod";
import { AppError } from "@/lib/errors";
import { validateUrl } from "@/lib/ingest/ssrf";
import { truncateMarkdown } from "@/lib/ingest/web-extract";
import type { DocumentReader, IngestedDocument } from "./types";

/**
 * Hosted readers render JavaScript-heavy pages for us. We still run the SSRF
 * validator first so internal hostnames are rejected consistently, whichever
 * reader is configured.
 */
abstract class RemoteReader implements DocumentReader {
  abstract readonly id: "jina" | "firecrawl";
  constructor(
    protected readonly allowedPorts: Set<number>,
    protected readonly timeoutMs: number,
  ) {}

  protected abstract fetchMarkdown(url: URL, signal: AbortSignal): Promise<{ title: string; markdown: string }>;

  async read(url: URL, signal: AbortSignal): Promise<IngestedDocument> {
    await validateUrl(url, { allowedPorts: this.allowedPorts });
    const combined = AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs * 3)]);
    const { title, markdown } = await this.fetchMarkdown(url, combined);
    if (markdown.trim().length < 280) {
      throw new AppError("EXTRACTION_FAILED", "That page has too little readable text to analyze.");
    }
    return {
      kind: "web",
      finalUrl: url.toString(),
      title: title || url.hostname,
      author: null,
      siteName: url.hostname,
      leadImage: null,
      markdown: truncateMarkdown(markdown),
    };
  }
}

const JinaResponse = z.object({
  data: z.object({ title: z.string().optional().default(""), content: z.string() }),
});

export class JinaReader extends RemoteReader {
  readonly id = "jina" as const;
  constructor(allowedPorts: Set<number>, timeoutMs: number, private readonly apiKey?: string) {
    super(allowedPorts, timeoutMs);
  }
  protected async fetchMarkdown(url: URL, signal: AbortSignal) {
    const res = await fetch(`https://r.jina.ai/${url.toString()}`, {
      signal,
      headers: {
        accept: "application/json",
        "x-return-format": "markdown",
        ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
      },
    }).catch((e: unknown) => {
      throw new AppError("UPSTREAM_FETCH_FAILED", "The reader service couldn't be reached.", { cause: e });
    });
    if (!res.ok) throw new AppError("EXTRACTION_FAILED", `The reader service couldn't read that page (${res.status}).`);
    const parsed = JinaResponse.safeParse(await res.json());
    if (!parsed.success) throw new AppError("EXTRACTION_FAILED", "The reader service returned an unexpected response.");
    return { title: parsed.data.data.title, markdown: parsed.data.data.content };
  }
}

const FirecrawlResponse = z.object({
  success: z.boolean(),
  data: z
    .object({
      markdown: z.string().optional().default(""),
      metadata: z.object({ title: z.string().optional() }).partial().optional(),
    })
    .optional(),
  error: z.string().optional(),
});

export class FirecrawlReader extends RemoteReader {
  readonly id = "firecrawl" as const;
  constructor(allowedPorts: Set<number>, timeoutMs: number, private readonly apiKey: string) {
    super(allowedPorts, timeoutMs);
  }
  protected async fetchMarkdown(url: URL, signal: AbortSignal) {
    const res = await fetch("https://api.firecrawl.dev/v1/scrape", {
      method: "POST",
      signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({ url: url.toString(), formats: ["markdown"], onlyMainContent: true }),
    }).catch((e: unknown) => {
      throw new AppError("UPSTREAM_FETCH_FAILED", "The reader service couldn't be reached.", { cause: e });
    });
    const parsed = FirecrawlResponse.safeParse(await res.json().catch(() => null));
    if (!res.ok || !parsed.success || !parsed.data.success || !parsed.data.data) {
      throw new AppError("EXTRACTION_FAILED", "The reader service couldn't read that page.");
    }
    return { title: parsed.data.data.metadata?.title ?? "", markdown: parsed.data.data.markdown };
  }
}
