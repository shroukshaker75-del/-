import { z } from "zod";
import { ScrapeError } from "./errors";

const HttpUrlSchema = z
  .string()
  .url()
  .refine((value) => value.startsWith("http://") || value.startsWith("https://"), {
    message: "URL must use http or https",
  });

/**
 * Normalize a user-supplied URL: trim, prepend https:// when no protocol is
 * given (e.g. "example.com" -> "https://example.com"), and validate it against
 * Zod. Throws ScrapeError(INVALID_URL) when the result is not a valid http(s) URL.
 */
export function normalizeUrl(input: string): string {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    throw new ScrapeError("URL is required", "INVALID_URL");
  }

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  const parsed = HttpUrlSchema.safeParse(withProtocol);
  if (!parsed.success) {
    throw new ScrapeError(`Invalid website URL: ${trimmed}`, "INVALID_URL");
  }

  return parsed.data;
}