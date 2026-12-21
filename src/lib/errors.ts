/**
 * Typed application errors. Every error that can reach a client is an AppError
 * with a stable `code`, a user-safe `message`, an HTTP status and a retry hint.
 */
export const ERROR_CODES = {
  INVALID_INPUT: { status: 400, retryable: false },
  INVALID_URL: { status: 400, retryable: false },
  BLOCKED_URL: { status: 400, retryable: false },
  UNSUPPORTED_CONTENT: { status: 415, retryable: false },
  CONTENT_TOO_LARGE: { status: 413, retryable: false },
  EXTRACTION_FAILED: { status: 422, retryable: false },
  VIDEO_UNAVAILABLE: { status: 422, retryable: false },
  UPSTREAM_FETCH_FAILED: { status: 502, retryable: true },
  UPSTREAM_TIMEOUT: { status: 504, retryable: true },
  AI_NOT_CONFIGURED: { status: 503, retryable: false },
  AI_FAILED: { status: 502, retryable: true },
  AI_INVALID_OUTPUT: { status: 502, retryable: true },
  SEARCH_FAILED: { status: 502, retryable: true },
  RATE_LIMITED: { status: 429, retryable: true },
  NOT_FOUND: { status: 404, retryable: false },
  IN_PROGRESS: { status: 409, retryable: true },
  INTERNAL: { status: 500, retryable: true },
} as const satisfies Record<string, { status: number; retryable: boolean }>;

export type ErrorCode = keyof typeof ERROR_CODES;

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly retryable: boolean;
  readonly retryAfterSec: number | undefined;

  constructor(code: ErrorCode, message: string, opts: { cause?: unknown; retryAfterSec?: number } = {}) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = "AppError";
    this.code = code;
    this.status = ERROR_CODES[code].status;
    this.retryable = ERROR_CODES[code].retryable;
    this.retryAfterSec = opts.retryAfterSec;
  }

  toJSON(): ErrorPayload {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      ...(this.retryAfterSec !== undefined ? { retryAfterSec: this.retryAfterSec } : {}),
    };
  }
}

export interface ErrorPayload {
  code: ErrorCode;
  message: string;
  retryable: boolean;
  retryAfterSec?: number;
}

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}

/** Convert anything thrown into an AppError without leaking internals. */
export function toAppError(e: unknown): AppError {
  if (isAppError(e)) return e;
  if (e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError")) {
    return new AppError("UPSTREAM_TIMEOUT", "This took too long and was stopped. Please try again.", { cause: e });
  }
  return new AppError("INTERNAL", "Something went wrong on our side. Please try again.", { cause: e });
}

export function errorResponse(e: unknown): Response {
  const err = toAppError(e);
  if (err.code === "INTERNAL") console.error("[internal-error]", err.cause ?? err);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (err.retryAfterSec !== undefined) headers["retry-after"] = String(err.retryAfterSec);
  return new Response(JSON.stringify({ error: err.toJSON() }), { status: err.status, headers });
}
