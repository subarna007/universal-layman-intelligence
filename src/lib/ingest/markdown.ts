export const MAX_MARKDOWN_CHARS = 120_000;

export function truncateMarkdown(md: string, max = MAX_MARKDOWN_CHARS): string {
  if (md.length <= max) return md;
  const cut = md.slice(0, max);
  const lastBreak = cut.lastIndexOf("\n\n");
  return `${cut.slice(0, lastBreak > max * 0.8 ? lastBreak : max)}\n\n[…content truncated for length…]`;
}
