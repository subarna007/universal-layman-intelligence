import "server-only";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { LRUCache } from "lru-cache";
import { getEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";

export type LimitBucket = "analyze" | "search";

export interface RateLimitResult {
  success: boolean;
  remaining: number;
  resetAt: number;
}

export interface RateLimiter {
  limit(bucket: LimitBucket, key: string): Promise<RateLimitResult>;
}

interface Window {
  limit: number;
  windowMs: number;
}

function windows(): Record<LimitBucket, Window> {
  const env = getEnv();
  return {
    analyze: { limit: env.RATE_LIMIT_ANALYZE_PER_HOUR, windowMs: 60 * 60 * 1000 },
    search: { limit: env.RATE_LIMIT_SEARCH_PER_MIN, windowMs: 60 * 1000 },
  };
}

/**
 * Sliding-log limiter held in process memory. Correct for a single Node
 * process (local dev, Docker). On multi-instance serverless use Upstash.
 */
export class MemoryRateLimiter implements RateLimiter {
  private readonly logs = new LRUCache<string, number[]>({ max: 50_000, ttl: 60 * 60 * 1000 });
  constructor(
    private readonly config: Record<LimitBucket, Window>,
    private readonly now: () => number = Date.now,
  ) {}

  async limit(bucket: LimitBucket, key: string): Promise<RateLimitResult> {
    const { limit, windowMs } = this.config[bucket];
    const t = this.now();
    const id = `${bucket}:${key}`;
    const hits = (this.logs.get(id) ?? []).filter((ts) => ts > t - windowMs);
    if (hits.length >= limit) {
      this.logs.set(id, hits);
      return { success: false, remaining: 0, resetAt: (hits[0] ?? t) + windowMs };
    }
    hits.push(t);
    this.logs.set(id, hits);
    return { success: true, remaining: limit - hits.length, resetAt: (hits[0] ?? t) + windowMs };
  }
}

class UpstashRateLimiter implements RateLimiter {
  private readonly limiters: Record<LimitBucket, Ratelimit>;
  constructor(redis: Redis, config: Record<LimitBucket, Window>) {
    const make = (bucket: LimitBucket) =>
      new Ratelimit({
        redis,
        prefix: `uli:${bucket}`,
        limiter: Ratelimit.slidingWindow(config[bucket].limit, `${config[bucket].windowMs} ms`),
      });
    this.limiters = { analyze: make("analyze"), search: make("search") };
  }
  async limit(bucket: LimitBucket, key: string): Promise<RateLimitResult> {
    const r = await this.limiters[bucket].limit(key);
    return { success: r.success, remaining: r.remaining, resetAt: r.reset };
  }
}

let singleton: RateLimiter | undefined;

export function getRateLimiter(): RateLimiter {
  if (singleton) return singleton;
  const env = getEnv();
  singleton =
    env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN
      ? new UpstashRateLimiter(
          new Redis({ url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN }),
          windows(),
        )
      : new MemoryRateLimiter(windows());
  return singleton;
}

export function setRateLimiterForTests(limiter: RateLimiter | undefined): void {
  singleton = limiter;
}

/** Best-effort client IP. Only trusts proxy headers when configured to. */
export function clientIp(req: Request): string {
  if (getEnv().TRUST_PROXY_HEADERS) {
    const xff = req.headers.get("x-forwarded-for");
    const first = xff?.split(",")[0]?.trim();
    if (first) return first;
    const real = req.headers.get("x-real-ip")?.trim();
    if (real) return real;
  }
  return "anonymous";
}

export async function enforceRateLimit(bucket: LimitBucket, req: Request): Promise<void> {
  const result = await getRateLimiter().limit(bucket, clientIp(req));
  if (!result.success) {
    const retryAfterSec = Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000));
    throw new AppError("RATE_LIMITED", `Too many requests. Try again in ${retryAfterSec}s.`, { retryAfterSec });
  }
}
