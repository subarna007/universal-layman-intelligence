import { AppError } from "@/lib/errors";
import { truncateMarkdown } from "@/lib/ingest/markdown";
import { safeFetch } from "@/lib/ingest/ssrf";
import type { DocumentReader, IngestedDocument } from "./types";

const HTML_TYPES = ["text/html", "application/xhtml+xml"];
const ALLOWED = [...HTML_TYPES, "text/plain", "text/markdown", "application/pdf"];
/** Gemini accepts inline PDFs well under this size. */
const MAX_PDF_BYTES = 18 * 1024 * 1024;

export interface LocalReaderConfig {
  allowedPorts: Set<number>;
  timeoutMs: number;
  maxBytes: number;
}

export class LocalReader implements DocumentReader {
  readonly id = "local" as const;
  constructor(private readonly config: LocalReaderConfig) {}

  async read(url: URL, signal: AbortSignal): Promise<IngestedDocument> {
    const isLikelyPdf = url.pathname.toLowerCase().endsWith(".pdf");
    const res = await safeFetch(url, {
      allowedPorts: this.config.allowedPorts,
      timeoutMs: this.config.timeoutMs,
      maxBytes: isLikelyPdf ? Math.max(this.config.maxBytes, MAX_PDF_BYTES) : this.config.maxBytes,
      allowedContentTypes: ALLOWED,
      signal,
    });
    const finalUrl = res.finalUrl.toString();

    if (res.contentType === "application/pdf") {
      if (res.body.length > MAX_PDF_BYTES) throw new AppError("CONTENT_TOO_LARGE", "That PDF is too large to analyze.");
      const name = decodeURIComponent(res.finalUrl.pathname.split("/").pop() ?? "") || res.finalUrl.hostname;
      return {
        kind: "pdf",
        finalUrl,
        title: name.replace(/\.pdf$/i, "").replace(/[-_]+/g, " ").trim() || "PDF document",
        base64: res.body.toString("base64"),
        bytes: res.body.length,
      };
    }

    // jsdom is heavy: load the HTML extractor only for pages that need it.
    const { decodeBody, extractArticle } = await import("@/lib/ingest/web-extract");
    const text = decodeBody(res.body);
    if (HTML_TYPES.includes(res.contentType)) {
      const a = extractArticle(text, finalUrl);
      return {
        kind: "web",
        finalUrl,
        title: a.title,
        author: a.author,
        siteName: a.siteName,
        leadImage: a.leadImage,
        markdown: a.markdown,
      };
    }

    if (text.trim().length < 200) throw new AppError("EXTRACTION_FAILED", "That file has too little text to analyze.");
    return {
      kind: "web",
      finalUrl,
      title: res.finalUrl.pathname.split("/").pop() || res.finalUrl.hostname,
      author: null,
      siteName: res.finalUrl.hostname,
      leadImage: null,
      markdown: truncateMarkdown(text),
    };
  }
}
