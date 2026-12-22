import { z } from "zod";

/**
 * Server-side environment, validated once at first access.
 * Never import this from a client component: it carries secrets.
 */
const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optionalString = z.preprocess(emptyToUndefined, z.string().min(1).optional());
const intWithDefault = (def: number) => z.preprocess(emptyToUndefined, z.coerce.number().int().positive().default(def));

const ServerEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  GEMINI_API_KEY: optionalString,
  // Flash-Lite is the fastest video-capable model; bigger models are the overload fallbacks.
  GEMINI_VIDEO_MODEL: z.preprocess(emptyToUndefined, z.string().default("gemini-3.5-flash-lite")),
  GEMINI_TEXT_MODEL: z.preprocess(emptyToUndefined, z.string().default("gemini-3.5-flash-lite")),
  // Tried in order when a model is overloaded (429/5xx) after retries. Must support YouTube video.
  GEMINI_FALLBACK_MODELS: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .default("gemini-4-hydrogen,gemini-3.8-flash")
      .transform((v) => v.split(",").map((m) => m.trim()).filter(Boolean)),
  ),
  GEMINI_THINKING_LEVEL: z.preprocess(emptyToUndefined, z.enum(["minimal", "low", "medium", "high"]).default("low")),
  VIDEO_MEDIA_RESOLUTION: z.preprocess(emptyToUndefined, z.enum(["low", "medium", "high"]).default("low")),
  // A model that has not started writing within this many ms is abandoned for the next one.
  TEXT_ATTEMPT_TIMEOUT_MS: intWithDefault(25_000),
  VIDEO_ATTEMPT_TIMEOUT_MS: intWithDefault(45_000),
  // If the current model is still quiet after this long, start the next one alongside it.
  TEXT_HEDGE_MS: intWithDefault(10_000),
  VIDEO_HEDGE_MS: intWithDefault(14_000),
  /** A model that stops mid-answer for this long is dropped for the next one. */
  STREAM_STALL_MS: intWithDefault(12_000),
  // Hard ceiling for one Stage A call once it is writing.
  GEMINI_CALL_TIMEOUT_MS: intWithDefault(120_000),
  GEMINI_STRUCTURE_MODEL: z.preprocess(emptyToUndefined, z.string().default("gemini-3.5-flash-lite")),
  // auto: static (fast) for normal videos, agentic (token-efficient) for long ones.
  VIDEO_PROCESSING: z.preprocess(emptyToUndefined, z.enum(["auto", "agentic", "static"]).default("auto")),
  LONG_VIDEO_MINUTES: intWithDefault(20),

  // On Vercel only /tmp is writable: default there to a per-instance SQLite cache.
  // Set a Turso or Postgres URL for durable, shared storage.
  DATABASE_URL: z.preprocess(
    emptyToUndefined,
    z.string().default(process.env.VERCEL ? "file:/tmp/app.db" : "file:./data/app.db"),
  ),
  DATABASE_AUTH_TOKEN: optionalString,

  SEARCH_PROVIDER: z.preprocess(
    emptyToUndefined,
    z.enum(["gemini", "serper", "tavily", "brave", "none"]).default("gemini"),
  ),
  SERPER_API_KEY: optionalString,
  TAVILY_API_KEY: optionalString,
  BRAVE_API_KEY: optionalString,

  READER_PROVIDER: z.preprocess(emptyToUndefined, z.enum(["local", "jina", "firecrawl"]).default("local")),
  JINA_API_KEY: optionalString,
  FIRECRAWL_API_KEY: optionalString,

  YOUTUBE_API_KEY: optionalString,
  // Optional Supadata key for cloud-reliable YouTube captions (TRANSCRIPT_API_KEY is an alias).
  SUPADATA_API_KEY: optionalString,
  TRANSCRIPT_API_KEY: optionalString,

  UPSTASH_REDIS_REST_URL: z.preprocess(emptyToUndefined, z.url().optional()),
  UPSTASH_REDIS_REST_TOKEN: optionalString,
  RATE_LIMIT_ANALYZE_PER_HOUR: intWithDefault(10),
  RATE_LIMIT_SEARCH_PER_MIN: intWithDefault(20),

  FETCH_TIMEOUT_MS: intWithDefault(10_000),
  FETCH_MAX_BYTES: intWithDefault(5 * 1024 * 1024),
  SSRF_ALLOWED_PORTS: z.preprocess(emptyToUndefined, z.string().default("80,443")),
  TRUST_PROXY_HEADERS: z.preprocess(
    emptyToUndefined,
    z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
  ),
});

export type ServerEnv = z.infer<typeof ServerEnvSchema>;

let cached: ServerEnv | undefined;

export function getEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = ServerEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  cached = parsed.data;
  return cached;
}

/** Test helper: forget the memoised env so a test can change process.env. */
export function resetEnvCache(): void {
  cached = undefined;
}

export function allowedPorts(env: ServerEnv = getEnv()): Set<number> {
  return new Set(
    env.SSRF_ALLOWED_PORTS.split(",")
      .map((p) => Number.parseInt(p.trim(), 10))
      .filter((p) => Number.isInteger(p) && p > 0 && p < 65536),
  );
}
