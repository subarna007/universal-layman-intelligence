import { z } from "zod";

export const SourceCardSchema = z.object({
  title: z.string().min(1),
  url: z.url({ protocol: /^https?$/ }),
  domain: z.string(),
  snippet: z.string().nullable(),
});
export type SourceCard = z.infer<typeof SourceCardSchema>;

export const SearchProviderIdSchema = z.enum(["gemini", "serper", "tavily", "brave", "links"]);
export type SearchProviderId = z.infer<typeof SearchProviderIdSchema>;

export const DeepSearchResultSchema = z.object({
  query: z.string(),
  answer: z.string().nullable(),
  sources: z.array(SourceCardSchema),
  googleUrl: z.url(),
  relatedLinks: z.array(z.object({ label: z.string(), url: z.url() })),
  provider: SearchProviderIdSchema,
  cached: z.boolean(),
});
export type DeepSearchResult = z.infer<typeof DeepSearchResultSchema>;
