import { NextRequest, NextResponse } from "next/server";

/**
 * Request body size limit middleware.
 *
 * Next.js does not enforce body size limits on API routes by default.
 * This helper checks the `content-length` header and rejects oversized requests
 * before the body is parsed, preventing DoS via large payloads.
 */

export const DEFAULT_MAX_BODY_SIZE = 1 * 1024 * 1024; // 1 MB

export interface BodySizeLimitOptions {
  /** Maximum allowed body size in bytes. Defaults to 1 MB. */
  maxSize?: number;
  /** Custom error message. */
  message?: string;
}

/**
 * Check if the request body exceeds the size limit.
 * Returns a 413 response if it does, otherwise returns null to continue.
 */
export function checkBodySizeLimit(
  req: NextRequest,
  options: BodySizeLimitOptions = {}
): NextResponse | null {
  const maxSize = options.maxSize ?? DEFAULT_MAX_BODY_SIZE;
  const contentLength = req.headers.get("content-length");

  if (contentLength) {
    const size = parseInt(contentLength, 10);
    if (!isNaN(size) && size > maxSize) {
      return NextResponse.json(
        {
          error: "PAYLOAD_TOO_LARGE",
          message: options.message ?? `Request body exceeds ${maxSize} byte limit.`,
        },
        { status: 413 }
      );
    }
  }

  // If no content-length (e.g., chunked encoding), we can't pre-check.
  // The body parser will still enforce Next.js internal limits.
  return null;
}

/**
 * Wrapper for API route handlers that enforces a body size limit.
 * Usage:
 *   export async function POST(req: NextRequest) {
 *     const sizeError = withBodySizeLimit(req);
 *     if (sizeError) return sizeError;
 *     // ... handler logic
 *   }
 */
export function withBodySizeLimit(
  req: NextRequest,
  options: BodySizeLimitOptions = {}
): NextResponse | null {
  return checkBodySizeLimit(req, options);
}