import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";
import { AppError } from "@/lib/errors";
import { truncateMarkdown } from "./markdown";

export { truncateMarkdown } from "./markdown";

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


function meta(doc: ParentNode, ...selectors: string[]): string | null {
  for (const sel of selectors) {
    const v = doc.querySelector(sel)?.getAttribute("content")?.trim();
    if (v) return v;
  }
  return null;
}

/** Elements that never carry article text and may carry active content. */
const STRIP_SELECTORS = "script, style, noscript, template, iframe, object, embed, form, svg, math, link, meta[http-equiv]";

/**
 * Extract the readable article from raw HTML.
 *
 * linkedom is a pure-JS DOM (no native code, no ESM-only dependencies), so it
 * runs on serverless platforms where jsdom's dependency chain fails to load.
 * Nothing executes: linkedom has no script engine, and `sanitizeTree` removes
 * active elements, event handlers and script URLs before Readability runs.
 * (DOMPurify reports itself unsupported on linkedom and would pass HTML through
 * untouched, so sanitizing is done explicitly here and covered by tests.)
 */
export function extractArticle(html: string, pageUrl: string): ExtractedArticle {
  const { document } = parseHTML(html);
  const leadImageRaw = meta(document, 'meta[property="og:image"]', 'meta[name="twitter:image"]');
  const siteName = meta(document, 'meta[property="og:site_name"]');
  const fallbackTitle =
    meta(document, 'meta[property="og:title"]', 'meta[name="twitter:title"]') ?? document.title?.trim() ?? "";

  sanitizeTree(document);

  const article = new Readability(document as unknown as Document, { charThreshold: 200, keepClasses: false }).parse();
  if (!article?.content) {
    throw new AppError(
      "EXTRACTION_FAILED",
      "Couldn't find readable article text on that page. It may need JavaScript to load — try setting READER_PROVIDER=jina.",
    );
  }

  const markdown = truncateMarkdown(
    turndown
      .turndown(article.content)
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  );

  if (markdown.replace(/\s+/g, " ").length < MIN_USEFUL_CHARS) {
    throw new AppError(
      "EXTRACTION_FAILED",
      "That page has too little readable text to analyze. It may load its content with JavaScript.",
    );
  }

  const leadImage = leadImageRaw ? absoluteHttpUrl(leadImageRaw, pageUrl) : null;
  return {
    title: (article.title?.trim() || fallbackTitle || new URL(pageUrl).hostname).slice(0, 300),
    author: article.byline?.trim() || meta(document, 'meta[name="author"]'),
    siteName: article.siteName?.trim() || siteName,
    excerpt: article.excerpt?.trim() || null,
    markdown,
    leadImage,
  };
}

const URL_ATTRS = new Set(["href", "src", "srcset", "action", "formaction", "poster", "xlink:href", "background"]);
const UNSAFE_URL = /^\s*(javascript|vbscript|data|file):/i;

/** Strip everything that could execute or exfiltrate, in place. */
export function sanitizeTree(root: ParentNode): void {
  for (const el of root.querySelectorAll(STRIP_SELECTORS)) el.remove();
  for (const el of root.querySelectorAll("*")) {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on") || name === "style" || name === "srcdoc") {
        el.removeAttribute(attr.name);
      } else if (URL_ATTRS.has(name) && UNSAFE_URL.test(attr.value.replace(/[\u0000-\u001f\s]+/g, ""))) {
        el.removeAttribute(attr.name);
      }
    }
  }
}

function absoluteHttpUrl(value: string, base: string): string | null {
  try {
    const u = new URL(value, base);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function decodeBody(body: Buffer): string {
  // Honour a UTF-16 BOM; otherwise UTF-8 is overwhelmingly the norm on today's web.
  if (body[0] === 0xff && body[1] === 0xfe) return body.toString("utf16le");
  return body.toString("utf8");
}
