import { z } from "zod";

/**
 * Extracts a JSON value from raw LLM text.
 *
 * Providers occasionally wrap JSON in markdown fences or add prose around it
 * (especially text-mode generation). We first try a direct parse, then fall
 * back to locating the outermost `{ ... }` block.
 */
export function extractJsonValue(raw: string): unknown {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    throw new Error("Empty response from LLM — expected JSON.");
  }

  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    // Fall through to block extraction.
  }

  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start !== -1 && end !== -1 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1)) as unknown;
    } catch {
      // Fall through to the error below.
    }
  }

  throw new Error(
    "LLM response did not contain a valid JSON object: " + truncated(raw),
  );
}

/**
 * Parses raw LLM text as JSON and validates it against a Zod schema.
 *
 * The LLMGateway interface passes `schema: unknown`; implementations treat it
 * as a Zod schema so callers can validate the structured output at runtime.
 */
export function parseJsonWithSchema<T>(raw: string, schema: unknown): T {
  const zodSchema = schema as z.ZodType<unknown>;
  const value = extractJsonValue(raw);
  return zodSchema.parse(value) as T;
}

function truncated(raw: string): string {
  const max = 200;
  return raw.length > max ? `${raw.slice(0, max)}…` : raw;
}