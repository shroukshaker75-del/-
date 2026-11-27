/**
 * Small fetch wrapper for JSON APIs.
 *
 * organizationId is the client's workspace *selection* (localStorage mirror,
 * see `@/lib/org-client`). It is never trusted: every route resolves the
 * tenant server-side via `resolveOrgContext`/`requireOrg`, which validate the
 * selection against the signed-in user's memberships (403 otherwise). In dev
 * (`AUTH_REQUIRED=false`, no session) the selection must still name a real
 * Organization row.
 */
import { getOrgId } from "@/features/workspace/hooks/selection";
import { parseApiError, type ErrorDescription } from "@/shared/errors/guidance";

interface ApiOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
}

/**
 * A failed API call, carrying the full error contract the route returned.
 *
 * This used to collapse every failure to `new Error(res.body.error)`, which
 * threw away the machine code, guidance and action link that
 * `brainMissingResponse` / `orgErrorResponse` already build. A BRAIN_MISSING
 * response reached the UI as a dead-end sentence with no "Complete onboarding"
 * link — and a form that swallowed it looked like a button that did nothing.
 *
 * Still an `Error` and `message` is still a human-readable sentence, so the
 * many `err instanceof Error ? err.message : "…"` call sites are unaffected.
 */
export class ApiError extends Error {
  /** The full description, ready to hand to `<ErrorNotice error={…} />`. */
  readonly description: ErrorDescription;
  readonly status: number;
  /** The raw parsed response body, for callers that need the details. */
  readonly body: unknown;

  constructor(status: number, body: unknown) {
    const description = parseApiError(status, body);
    super(description.message || `Request failed (${status})`);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
    this.description = description;
  }
}

/**
 * Narrow an unknown catch value to its full description.
 *
 * Use this where the point is showing the user what to do next; for a bare
 * inline message `err.message` is still fine.
 */
export function errorDescriptionOf(
  error: unknown,
): ErrorDescription | null {
  return error instanceof ApiError ? error.description : null;
}

export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: options.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      "x-organization-id": getOrgId(),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      // Empty or non-JSON body — ApiError still produces a usable description.
    }
    throw new ApiError(res.status, body);
  }

  return (await res.json()) as T;
}
