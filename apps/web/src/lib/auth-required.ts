/**
 * Single source of truth for whether sign-in is required.
 *
 * Auth is opt-in during local development (`AUTH_REQUIRED`), but production
 * fails closed: a deploy that forgets to set `AUTH_REQUIRED=true` must never
 * serve tenant data to signed-out callers. Set `ALLOW_ANONYMOUS_DEV=true`
 * only for a production-mode preview that deliberately needs the old
 * anonymous behavior.
 *
 * Kept dependency-free so both the Edge middleware and Node route handlers can
 * share one policy (middleware cannot import `@/lib/org`, which pulls Prisma).
 */
export function computeAuthRequired(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.AUTH_REQUIRED?.trim().toLowerCase() === "true") return true;

  return (
    env.NODE_ENV === "production" &&
    env.ALLOW_ANONYMOUS_DEV?.trim().toLowerCase() !== "true"
  );
}
