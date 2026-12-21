import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { Agent, type Dispatcher, request } from "undici";
import { AppError } from "@/lib/errors";

/**
 * SSRF guard.
 *
 * 1. Only http/https on an allow-listed port, no embedded credentials.
 * 2. Every address the host resolves to must be public unicast.
 * 3. The TCP connection is pinned to the already-validated IP through a custom
 *    `lookup`, so a second DNS answer (rebinding) can never redirect it.
 * 4. Redirects are followed manually and every hop is re-validated.
 * 5. Response size and time are capped while streaming.
 */

const BLOCKED_RANGES = new Set([
  "unspecified",
  "broadcast",
  "multicast",
  "linkLocal",
  "loopback",
  "carrierGradeNat",
  "private",
  "reserved",
  "uniqueLocal",
  "ipv4Mapped",
  "rfc6145",
  "rfc6052",
  "6to4",
  "teredo",
  "benchmarking",
  "amt",
  "as112",
  "as112v6",
  "orchid2",
  "droneRemoteIdProtocolEntityTags",
  "deprecated",
]);

/** True when the literal IP address is safe to connect to. */
export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  let parsed = ipaddr.parse(address);
  if (parsed.kind() === "ipv6") {
    const v6 = parsed as ipaddr.IPv6;
    if (v6.isIPv4MappedAddress()) parsed = v6.toIPv4Address();
  }
  const range = parsed.range();
  if (BLOCKED_RANGES.has(range)) return false;
  if (parsed.kind() === "ipv4") {
    const [a, b] = (parsed as ipaddr.IPv4).octets;
    // 0.0.0.0/8 "this network", 192.0.0.0/24 IETF protocol assignments, 198.18/15 benchmarking.
    if (a === 0 || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19))) return false;
  }
  return range === "unicast";
}

const BLOCKED_HOSTNAMES = [/^localhost$/i, /\.localhost$/i, /\.local$/i, /\.internal$/i, /^metadata(\.google\.internal)?$/i];

export type Resolver = (hostname: string) => Promise<{ address: string; family: number }[]>;

const defaultResolver: Resolver = (hostname) => dnsLookup(hostname, { all: true, verbatim: true });

export interface ValidatedTarget {
  url: URL;
  address: string;
  family: 4 | 6;
}

export async function validateUrl(
  input: URL | string,
  opts: { allowedPorts: Set<number>; resolver?: Resolver },
): Promise<ValidatedTarget> {
  let url: URL;
  try {
    url = typeof input === "string" ? new URL(input) : new URL(input.toString());
  } catch {
    throw new AppError("INVALID_URL", "That doesn't look like a valid link.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new AppError("BLOCKED_URL", "Only http and https links can be analyzed.");
  }
  if (url.username || url.password) {
    throw new AppError("BLOCKED_URL", "Links containing usernames or passwords are not allowed.");
  }
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  if (!opts.allowedPorts.has(port)) {
    throw new AppError("BLOCKED_URL", `Port ${port} is not allowed.`);
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (BLOCKED_HOSTNAMES.some((re) => re.test(hostname))) {
    throw new AppError("BLOCKED_URL", "Links to local or internal hosts are not allowed.");
  }

  let addresses: { address: string; family: number }[];
  if (isIP(hostname)) {
    addresses = [{ address: hostname, family: isIP(hostname) }];
  } else {
    try {
      addresses = await (opts.resolver ?? defaultResolver)(hostname);
    } catch {
      throw new AppError("UPSTREAM_FETCH_FAILED", `Couldn't find the website "${hostname}".`);
    }
  }
  if (addresses.length === 0) {
    throw new AppError("UPSTREAM_FETCH_FAILED", `Couldn't find the website "${hostname}".`);
  }
  // Reject if ANY answer is private: an attacker could otherwise race the resolver.
  for (const a of addresses) {
    if (!isPublicAddress(a.address)) {
      throw new AppError("BLOCKED_URL", "Links to private or internal network addresses are not allowed.");
    }
  }
  const first = addresses[0]!;
  return { url, address: first.address, family: first.family === 6 ? 6 : 4 };
}

export interface SafeFetchOptions {
  allowedPorts: Set<number>;
  timeoutMs: number;
  maxBytes: number;
  maxRedirects?: number;
  accept?: string;
  allowedContentTypes?: string[];
  signal?: AbortSignal;
  resolver?: Resolver;
}

export interface SafeFetchResult {
  finalUrl: URL;
  status: number;
  contentType: string;
  body: Buffer;
}

function pinnedAgent(target: ValidatedTarget): Agent {
  return new Agent({
    connect: {
      // Pin the socket to the validated IP; SNI / Host header still use the hostname.
      lookup: (_hostname, options, callback) => {
        if (typeof options === "object" && options !== null && "all" in options && options.all) {
          (callback as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [
            { address: target.address, family: target.family },
          ]);
        } else {
          callback(null, target.address, target.family);
        }
      },
    },
    headersTimeout: 15_000,
    bodyTimeout: 15_000,
  });
}

export async function safeFetch(input: URL | string, opts: SafeFetchOptions): Promise<SafeFetchResult> {
  const maxRedirects = opts.maxRedirects ?? 5;
  const timeout = AbortSignal.timeout(opts.timeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;

  let current: URL = typeof input === "string" ? new URL(input) : input;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const target = await validateUrl(current, { allowedPorts: opts.allowedPorts, resolver: opts.resolver });
    const dispatcher = pinnedAgent(target);
    let res: Dispatcher.ResponseData;
    try {
      res = await request(target.url, {
        method: "GET",
        dispatcher,
        signal,
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; LaymanIntelligenceBot/1.0; +https://github.com/subarna007)",
          accept: opts.accept ?? "text/html,application/xhtml+xml,application/pdf;q=0.9,text/plain;q=0.8",
          "accept-language": "en;q=1.0,*;q=0.5",
        },
      });
    } catch (e) {
      await dispatcher.close().catch(() => undefined);
      if (signal.aborted) throw new AppError("UPSTREAM_TIMEOUT", "The website took too long to respond.", { cause: e });
      throw new AppError("UPSTREAM_FETCH_FAILED", "Couldn't reach that website.", { cause: e });
    }

    try {
      if (res.statusCode >= 300 && res.statusCode < 400) {
        await res.body.dump();
        const location = headerValue(res.headers.location);
        if (!location) throw new AppError("UPSTREAM_FETCH_FAILED", "The website sent a broken redirect.");
        current = new URL(location, target.url);
        continue;
      }
      if (res.statusCode === 401 || res.statusCode === 403) {
        await res.body.dump();
        throw new AppError("EXTRACTION_FAILED", "That page is behind a login or blocks automated readers.");
      }
      if (res.statusCode === 404 || res.statusCode === 410) {
        await res.body.dump();
        throw new AppError("NOT_FOUND", "That page doesn't exist (404).");
      }
      if (res.statusCode >= 400) {
        await res.body.dump();
        throw new AppError("UPSTREAM_FETCH_FAILED", `The website responded with an error (${res.statusCode}).`);
      }

      const contentType = (headerValue(res.headers["content-type"]) ?? "").split(";")[0]!.trim().toLowerCase();
      if (opts.allowedContentTypes && !opts.allowedContentTypes.includes(contentType)) {
        await res.body.dump();
        throw new AppError("UNSUPPORTED_CONTENT", `This kind of file (${contentType || "unknown"}) can't be analyzed.`);
      }
      const declared = Number(headerValue(res.headers["content-length"]) ?? "0");
      if (declared > opts.maxBytes) {
        await res.body.dump();
        throw new AppError("CONTENT_TOO_LARGE", "That page is too large to analyze.");
      }

      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of res.body) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        total += buf.length;
        if (total > opts.maxBytes) {
          res.body.destroy();
          throw new AppError("CONTENT_TOO_LARGE", "That page is too large to analyze.");
        }
        chunks.push(buf);
      }
      return { finalUrl: target.url, status: res.statusCode, contentType, body: Buffer.concat(chunks) };
    } catch (e) {
      if (e instanceof AppError) throw e;
      if (signal.aborted) throw new AppError("UPSTREAM_TIMEOUT", "The website took too long to respond.", { cause: e });
      throw new AppError("UPSTREAM_FETCH_FAILED", "Couldn't read that website.", { cause: e });
    } finally {
      await dispatcher.close().catch(() => undefined);
    }
  }
  throw new AppError("UPSTREAM_FETCH_FAILED", "The website redirected too many times.");
}

function headerValue(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}
