import "server-only";

export const ANON_COOKIE = "uli_anon";
const ONE_YEAR_SEC = 60 * 60 * 24 * 365;
const ANON_ID = /^[A-Za-z0-9-]{20,64}$/;

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

/** Existing anonymous history id from the request, if valid. */
export function readAnonId(req: Request): string | null {
  const id = readCookie(req, ANON_COOKIE);
  return id && ANON_ID.test(id) ? id : null;
}

/**
 * Returns the visitor's anonymous id, minting one when absent. `setCookie` is
 * the header value to attach to the response when a new id was created.
 */
export function getOrCreateAnonId(req: Request): { anonId: string; setCookie: string | null } {
  const existing = readAnonId(req);
  if (existing) return { anonId: existing, setCookie: null };
  const anonId = crypto.randomUUID();
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  return {
    anonId,
    setCookie: `${ANON_COOKIE}=${anonId}; Path=/; Max-Age=${ONE_YEAR_SEC}; HttpOnly; SameSite=Lax${secure}`,
  };
}
