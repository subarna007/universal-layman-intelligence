export type IngestedDocument =
  | {
      kind: "web";
      finalUrl: string;
      title: string;
      author: string | null;
      siteName: string | null;
      leadImage: string | null;
      markdown: string;
    }
  | {
      kind: "pdf";
      finalUrl: string;
      title: string;
      /** Raw PDF bytes, base64-encoded for Gemini inline data. */
      base64: string;
      bytes: number;
    };

export interface DocumentReader {
  readonly id: "local" | "jina" | "firecrawl";
  read(url: URL, signal: AbortSignal): Promise<IngestedDocument>;
}
