import type { z } from "zod";
import { AppError } from "@/lib/errors";

const MAX_JSON_BYTES = 16 * 1024;

/** Parse and validate a JSON request body with a hard size cap. */
export async function parseJsonBody<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S>> {
  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new AppError("INVALID_INPUT", "Send the request as JSON.");
  }
  const text = await req.text();
  if (text.length > MAX_JSON_BYTES) throw new AppError("INVALID_INPUT", "The request is too large.");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new AppError("INVALID_INPUT", "The request body isn't valid JSON.");
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new AppError("INVALID_INPUT", parsed.error.issues[0]?.message ?? "The request is invalid.");
  }
  return parsed.data;
}

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json");
  if (!headers.has("cache-control")) headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(data), { ...init, headers });
}
