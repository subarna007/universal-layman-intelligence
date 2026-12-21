import { z } from "zod";

const DROP_KEYS = new Set(["$schema", "pattern", "format", "$id"]);
const SAFE_INT = 9007199254740991;

/**
 * Convert a Zod schema to a JSON Schema the Gemini API accepts: removes
 * keywords Gemini ignores or rejects and the safe-integer bounds Zod adds
 * to every `z.int()`.
 */
export function toGeminiJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const raw = z.toJSONSchema(schema, { target: "draft-2020-12", unrepresentable: "any" });
  return clean(raw) as Record<string, unknown>;
}

function clean(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(clean);
  if (node === null || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (DROP_KEYS.has(key)) continue;
    if ((key === "minimum" && value === -SAFE_INT) || (key === "maximum" && value === SAFE_INT)) continue;
    out[key] = clean(value);
  }
  return out;
}
