import { describe, expect, it } from "vitest";
import { parseHTML } from "linkedom";
import { extractArticle, sanitizeTree, truncateMarkdown } from "@/lib/ingest/web-extract";

const para = "Plain-English explanations help people understand complicated topics without a degree. ".repeat(6);

describe("extractArticle", () => {
  it("extracts readable markdown and strips scripts, handlers and styles", () => {
    const html = `<!doctype html><html><head><title>Test Article</title>
      <meta property="og:site_name" content="Example News"><meta property="og:image" content="https://example.com/i.png">
      <script>window.evil = true</script><style>body{color:red}</style></head>
      <body><nav>Menu Home About</nav><article><h1>Test Article</h1>
      <p>${para}</p><p>${para}</p><img src="x" onerror="alert(1)"><h2>Section two</h2><p>${para}</p>
      <a href="javascript:alert(2)">bad link</a> <a href=" JaVa\tScript:alert(3)">tricky</a> <a href="https://example.com/ok">good link</a>
      <iframe srcdoc="<script>alert(4)</script>"></iframe><div style="x" onclick="steal()">${para}</div>
      <script>alert("xss")</script></article><footer>© footer</footer></body></html>`;
    const a = extractArticle(html, "https://example.com/post");
    expect(a.title).toBe("Test Article");
    expect(a.siteName).toBe("Example News");
    expect(a.leadImage).toBe("https://example.com/i.png");
    expect(a.markdown).toContain("## Section two");
    expect(a.markdown).not.toMatch(/alert|evil|onerror|color:red|javascript|steal/i);
    expect(a.markdown).toContain("[good link](https://example.com/ok)");
  });

  it("fails clearly on pages without readable text", () => {
    expect(() => extractArticle("<html><body><div id=root></div></body></html>", "https://spa.example/")).toThrow(
      expect.objectContaining({ code: "EXTRACTION_FAILED" }),
    );
  });

  it("truncates very long markdown at a paragraph break", () => {
    const md = Array.from({ length: 200 }, (_, i) => `Paragraph ${i} ${"x".repeat(80)}`).join("\n\n");
    const out = truncateMarkdown(md, 5000);
    expect(out.length).toBeLessThan(5100);
    expect(out).toContain("content truncated");
  });
});

describe("sanitizeTree", () => {
  it("removes active elements, handlers and script URLs but keeps safe links", () => {
    const { document } = parseHTML(
      '<html><body><p onmouseover="x()" style="a">t<img src="data:image/svg+xml,<svg onload=alert(1)>"><a href="javascript:void(0)">j</a><a href="/rel">r</a></p><object data="x"></object><svg><script>1</script></svg></body></html>',
    );
    sanitizeTree(document);
    const html = document.body.innerHTML;
    expect(html).not.toMatch(/onmouseover|style=|data:|javascript:|<object|<svg|<script/i);
    expect(html).toContain('href="/rel"');
  });
});
