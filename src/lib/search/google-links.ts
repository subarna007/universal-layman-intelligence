/**
 * Zero-key fallback: deterministic links to established search engines so the
 * deep-dive feature always works, even with no search API configured.
 */
export function buildSearchQuery(query: string, context?: string): string {
  const q = query.trim().replace(/\s+/g, " ");
  if (!context) return q;
  const ctx = context.trim();
  // Only add context when the query doesn't already mention it.
  return ctx && !q.toLowerCase().includes(ctx.toLowerCase()) && q.split(" ").length < 4 ? `${q} ${ctx}` : q;
}

export function googleSearchUrl(query: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

export function relatedLinks(query: string): { label: string; url: string }[] {
  const q = encodeURIComponent(query);
  return [
    { label: "Google", url: `https://www.google.com/search?q=${q}` },
    { label: "Google News", url: `https://news.google.com/search?q=${q}` },
    { label: "Google Scholar", url: `https://scholar.google.com/scholar?q=${q}` },
    { label: "Wikipedia", url: `https://en.wikipedia.org/w/index.php?search=${q}` },
    { label: "YouTube", url: `https://www.youtube.com/results?search_query=${q}` },
  ];
}
