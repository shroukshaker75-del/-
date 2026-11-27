// ─── Auth-environment validation (F-004) ─────────────────────────────────────
// Root-.env loading happens deterministically in next.config.ts (anchored to
// __dirname, absolute path, before anything boots). The old cwd-relative
// loader lived here and flapped with the launcher's cwd: the process sometimes
// booted half-configured (DB reachable from an early client while sessions
// silently broke). This hook now only validates; see D-015.
//
// NOTE: no `process` member access may be added here — Next also compiles
// this file for the Edge runtime, which flags direct references as errors on
// every route build.

// Pin to the Node.js runtime so Next.js does not also compile this file for the
// Edge runtime, where Node APIs are unsupported (they surface as noisy
// "Ecmascript file had an error" warnings on every compilation).
export const runtime = "nodejs";

export async function register(): Promise<void> {
  // Provenance rule (D-014, hardened by D-015): root-.env loading happens in
  // next.config.ts by absolute path before anything boots, so this validation
  // sees the full environment no matter which cwd a wrapper leaves behind.
  //
  // OAuth origin normalisation is dynamically imported and gated on the Node
  // runtime: it touches node:fs (for the origin-change marker), which cannot be
  // bundled for Edge. This is the documented Next.js pattern for that split.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { bootOAuthOrigin } = await import("./lib/oauth-boot");
    bootOAuthOrigin();
  }
  validateAuthEnvOnce();
}

const VALIDATED_FLAG = "__amosAuthEnvValidated";

/**
 * Fail-fast contract for the auth environment (F-004).
 *
 * A missing NEXTAUTH_SECRET is a silent split-brain: NextAuth still issues
 * session cookies (dev fallback secret) while `readSessionUserId` returns
 * signed-out for every server read, so sign-in appears to succeed and then
 * /home bounces and every API reports no user. That must be loud at boot,
 * not discovered mid-session. It throws (refusing to boot) only when
 * AUTH_REQUIRED=true, where running without a secret would be a security
 * hole; otherwise it logs once and keeps local dev usable.
 *
 * Checks presence only — values are never printed.
 */
function validateAuthEnvOnce(): void {
  const seen = (globalThis as unknown as Record<string, unknown>)[VALIDATED_FLAG];
  if (seen) return;
  (globalThis as unknown as Record<string, unknown>)[VALIDATED_FLAG] = true;

  const authRequired = process.env.AUTH_REQUIRED?.trim().toLowerCase() === "true";
  const secret = process.env.NEXTAUTH_SECRET?.trim();
  if (!secret) {
    console.error(
      "[env] NEXTAUTH_SECRET is not set. Sign-in will appear to succeed while every " +
        "server-side session read returns signed-out (/home bounces, APIs report no user). " +
        "Set it in the repo-root .env (loaded here automatically) or in apps/web/.env.local. " +
        "Values are never logged; this message names the variable only.",
    );
    if (authRequired) {
      throw new Error(
        "NEXTAUTH_SECRET is required when AUTH_REQUIRED=true — refusing to boot into a split-brain.",
      );
    }
  }
  for (const key of ["DATABASE_URL", "NEXTAUTH_URL"] as const) {
    if (!process.env[key]?.trim()) {
      console.error(`[env] ${key} is not set. The web app may start but data/auth reads will fail.`);
    }
  }
}