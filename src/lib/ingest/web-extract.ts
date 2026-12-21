import { Readability } from "@mozilla/readability";
import createDOMPurify from "dompurify";
import { JSDOM, VirtualConsole } from "jsdom";
import TurndownService from "turndown";
import { AppError } from "@/lib/errors";

export const MAX_MARKDOWN_CHARS = 120_000;
const MIN_USEFUL_CHARS = 280;

export interface ExtractedArticle {
  title: string;
  author: string | null;
  siteName: string | null;
  excerpt: string | null;
  markdown: string;
  leadImage: string | null;
}

const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
  emDelimiter: "_",
});
turndown.remove(["script", "style", "noscript", "iframe", "form", "button"]);

export function truncateMarkdown(md: string, max = MAX_MARKDOWN_CHARS): string {
  if (md.length <= max) return md;
  const cut = md.slice(0, max);
  const lastBreak = cut.lastIndexOf("\n\n");
  return `${cut.slice(0, lastBreak > max * 0.8 ? lastBreak : max)}\n\n[…content truncated for length…]`;
}

function meta(doc: Document, ...selectors: string[]): string | null {
  for (const sel of selectors) {
    const v = doc.querySelector(sel)?.getAttribute("content")?.trim();
    if (v) return v;
  }
  return null;
}

/**
 * Extract the readable article from raw HTML. Scripts never execute: JSDOM is
 * created without `runScripts`, and the Readability output is sanitized with
 * DOMPurify before conversion to Markdown.
 */
export function extractArticle(html: string, pageUrl: string): ExtractedArticle {
  const virtualConsole = new VirtualConsole(); // swallow CSS/parse noise
  const dom = new JSDOM(html, { url: pageUrl, virtualConsole });
  try {
    const doc = dom.window.document;
    const leadImage = meta(doc, 'meta[property="og:image"]', 'meta[name="twitter:image"]');
    const siteName = meta(doc, 'meta[property="og:site_name"]');
    const fallbackTitle =
      meta(doc, 'meta[property="og:title"]', 'meta[name="twitter:title"]') ?? doc.title?.trim() ?? "";

    const article = new Readability(doc, { charThreshold: 200, keepClasses: false }).parse();
    if (!article?.content) {
      throw new AppError(
        "EXTRACTION_FAILED",
        "Couldn't find readable article text on that page. It may need JavaScript to load — try setting READER_PROVIDER=jina.",
      );
    }

    const purify = createDOMPurify(dom.window as unknown as Parameters<typeof createDOMPurify>[0]);
    const clean = purify.sanitize(article.content, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ["style", "form", "input", "button", "iframe", "svg", "math"],
      FORBID_ATTR: ["style", "onerror", "onload"],
    });
    const markdown = truncateMarkdown(
      turndown
        .turndown(clean)
        .replace(/\n{3,}/g, "\n\n")
        .trim(),
    );

    if (markdown.replace(/\s+/g, " ").length < MIN_USEFUL_CHARS) {
      throw new AppError(
        "EXTRACTION_FAILED",
        "That page has too little readable text to analyze. It may load its content with JavaScript.",
      );
    }

    return {
      title: (article.title?.trim() || fallbackTitle || new URL(pageUrl).hostname).slice(0, 300),
      author: article.byline?.trim() || meta(doc, 'meta[name="author"]'),
      siteName: article.siteName?.trim() || siteName,
      excerpt: article.excerpt?.trim() || null,
      markdown,
      leadImage: leadImage && /^https?:\/\//.test(leadImage) ? leadImage : null,
    };
  } finally {
    dom.window.close();
  }
}

export function decodeBody(body: Buffer): string {
  // Honour a UTF-16 BOM; otherwise UTF-8 is overwhelmingly the norm on today's web.
  if (body[0] === 0xff && body[1] === 0xfe) return body.toString("utf16le");
  return body.toString("utf8");
}
