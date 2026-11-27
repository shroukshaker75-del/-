/**
 * Public origin + OAuth redirect URIs — one source of truth.
 *
 * ─── The bug this module exists to prevent ───────────────────────────────────
 * Two OAuth callback bases were maintained by hand, in two files:
 *
 *   NEXTAUTH_URL   → NextAuth sign-in   (`/api/auth/callback/<provider>`)
 *   OAUTH_BASE_URL → social connect     (`/api/social-accounts/oauth/<p>/callback`)
 *
 * They drifted (sign-in pointed at localhost, social connect at a tunnel), so
 * Google answered every sign-in with `Error 400: redirect_uri_mismatch`: the
 * URI registered in the Console was not the URI the app actually sent. Worse,
 * free ngrok subdomains rotate on every restart, so the registered tunnel URI
 * went stale on its own.
 *
 * ─── The contract ───────────────────────────────────────────────────────────
 * `APP_URL` is the ONLY public-origin value a human edits. Both NEXTAUTH_URL
 * and OAUTH_BASE_URL are derived from it at boot (see `normalizeAuthOrigin`),
 * so they can never disagree again. NextAuth v4 gives NEXTAUTH_URL absolute
 * precedence over the request Host header, which is exactly why leaving it
 * stale silently breaks the flow instead of falling back to something sane.
 *
 * Keep this module dependency-free: it is imported by next.config.ts (build),
 * instrumentation.ts (server boot) and scripts/oauth-uris.ts (CLI).
 */

/** Env vars that must all resolve to the same origin. */
const DERIVED_ORIGIN_KEYS = ["NEXTAUTH_URL", "OAUTH_BASE_URL"] as const;

export interface PublicOrigin {
  /** Scheme + host + port, no path, no trailing slash. */
  origin: string;
  /** Lower-cased hostname (for tunnel-rotation checks). */
  host: string;
}

/**
 * Read the canonical origin from APP_URL, falling back to NEXT_PUBLIC_APP_URL.
 * Returns null when neither is set — callers then leave existing config alone
 * (the correct behaviour for a deployment that sets NEXTAUTH_URL directly).
 */
export function resolvePublicOrigin(): PublicOrigin | null {
  const raw = (process.env.APP_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "").trim();
  if (!raw) return null;

  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return { origin: url.origin, host: url.hostname.toLowerCase() };
  } catch {
    console.warn(
      `[auth] APP_URL is not a valid URL ("${raw}"). ` +
        "NEXTAUTH_URL / OAUTH_BASE_URL were left untouched — OAuth callbacks may not match.",
    );
    return null;
  }
}

/**
 * Force NEXTAUTH_URL and OAUTH_BASE_URL to APP_URL's origin.
 *
 * Called at server boot and from next.config.ts. A disagreement is logged
 * loudly rather than silently accepted: a stale NEXTAUTH_URL is the difference
 * between "sign-in works" and "redirect_uri_mismatch every time".
 */
export function normalizeAuthOrigin(): PublicOrigin | null {
  const resolved = resolvePublicOrigin();
  if (!resolved) return null;

  for (const key of DERIVED_ORIGIN_KEYS) {
    const current = process.env[key]?.trim().replace(/\/+$/, "");
    if (current && current !== resolved.origin) {
      console.warn(
        `[auth] ${key}="${current}" disagrees with APP_URL="${resolved.origin}". ` +
          `Using APP_URL. Edit APP_URL only — ${key} is derived from it.`,
      );
    }
    process.env[key] = resolved.origin;
  }

  return resolved;
}

/** NextAuth sign-in callback for a provider, e.g. `/api/auth/callback/google`. */
export function signInRedirectUri(origin: string, providerId: string): string {
  return `${origin}/api/auth/callback/${providerId}`;
}

/** Social-connect callback, e.g. `/api/social-accounts/oauth/youtube/callback`. */
export function socialRedirectUri(origin: string, provider: string): string {
  return `${origin}/api/social-accounts/oauth/${provider}/callback`;
}

export interface RedirectTarget {
  /** Human label for the flow. */
  label: string;
  /** Env var(s) naming the OAuth client that must own this URI. */
  clientEnv: string;
  /** Client id, when known. Public by design — it appears in the browser URL. */
  clientId?: string;
  /** The exact string to paste into the provider console. */
  uri: string;
  /** Which console to paste it into. */
  console: string;
}

function has(key: string): boolean {
  return Boolean(process.env[key]?.trim());
}

function hasPair(id: string, secret: string): boolean {
  return has(id) && has(secret);
}

function anyEnv(...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = process.env[key]?.trim();
    if (value) return value;
  }
  return undefined;
}

/**
 * Every redirect URI this app will send, for the flows that are actually
 * configured. Providers without credentials are omitted — they render no
 * button and therefore need no registration.
 */
export function oauthRedirectTargets(origin: string): RedirectTarget[] {
  const targets: RedirectTarget[] = [];

  // ── NextAuth sign-in providers (apps/web/src/lib/auth.ts) ──────────────────
  if (hasPair("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET")) {
    targets.push({
      label: "Google sign-in",
      clientEnv: "GOOGLE_CLIENT_ID",
      clientId: process.env.GOOGLE_CLIENT_ID,
      uri: signInRedirectUri(origin, "google"),
      console: "Google Cloud Console → Credentials → the GOOGLE_CLIENT_ID OAuth client",
    });
  }
  if (hasPair("GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET")) {
    targets.push({
      label: "GitHub sign-in",
      clientEnv: "GITHUB_CLIENT_ID",
      uri: signInRedirectUri(origin, "github"),
      console: "GitHub → Settings → Developer settings → OAuth Apps",
    });
  }
  if (hasPair("FACEBOOK_CLIENT_ID", "FACEBOOK_CLIENT_SECRET")) {
    targets.push({
      label: "Facebook sign-in",
      clientEnv: "FACEBOOK_CLIENT_ID",
      uri: signInRedirectUri(origin, "facebook"),
      console: "developers.facebook.com → Facebook Login → Settings",
    });
  }
  if (hasPair("AZURE_AD_CLIENT_ID", "AZURE_AD_CLIENT_SECRET")) {
    targets.push({
      label: "Microsoft sign-in",
      clientEnv: "AZURE_AD_CLIENT_ID",
      uri: signInRedirectUri(origin, "azure-ad"),
      console: "Microsoft Entra admin center → App registrations → Authentication",
    });
  }
  if (hasPair("LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET")) {
    targets.push({
      label: "LinkedIn sign-in",
      clientEnv: "LINKEDIN_CLIENT_ID",
      uri: signInRedirectUri(origin, "linkedin"),
      console: "developer.linkedin.com → Auth → Authorized redirect URLs",
    });
  }
  if (hasPair("TWITTER_CLIENT_ID", "TWITTER_CLIENT_SECRET")) {
    targets.push({
      label: "X sign-in",
      clientEnv: "TWITTER_CLIENT_ID",
      uri: signInRedirectUri(origin, "twitter"),
      console: "developer.x.com → User authentication settings",
    });
  }
  if (hasPair("APPLE_ID", "APPLE_SECRET")) {
    targets.push({
      label: "Apple sign-in",
      clientEnv: "APPLE_ID",
      uri: signInRedirectUri(origin, "apple"),
      console: "developer.apple.com → Services ID → Sign in with Apple",
    });
  }

  // ── Social-account connections (apps/web/src/lib/social-oauth.ts) ──────────
  if (has("META_APP_ID")) {
    targets.push({
      label: "Connect Meta (Facebook + Instagram)",
      clientEnv: "META_APP_ID",
      clientId: process.env.META_APP_ID,
      uri: socialRedirectUri(origin, "meta"),
      console: "developers.facebook.com → Facebook Login → Settings → Valid OAuth Redirect URIs",
    });
  }
  if (has("TIKTOK_CLIENT_KEY")) {
    targets.push({
      label: "Connect TikTok",
      clientEnv: "TIKTOK_CLIENT_KEY",
      clientId: process.env.TIKTOK_CLIENT_KEY,
      uri: socialRedirectUri(origin, "tiktok"),
      console: "developers.tiktok.com → Login Kit → Redirect URI",
    });
  }

  const youtubeClientId = anyEnv("YOUTUBE_CLIENT_ID", "GOOGLE_CLIENT_ID");
  if (youtubeClientId) {
    targets.push({
      label: "Connect YouTube",
      clientEnv: has("YOUTUBE_CLIENT_ID") ? "YOUTUBE_CLIENT_ID" : "GOOGLE_CLIENT_ID",
      clientId: youtubeClientId,
      uri: socialRedirectUri(origin, "youtube"),
      console: "Google Cloud Console → Credentials → the YouTube client",
    });
  }

  const threadsAppId = anyEnv("THREADS_APP_ID", "META_APP_ID");
  if (threadsAppId) {
    targets.push({
      label: "Connect Threads",
      clientEnv: has("THREADS_APP_ID") ? "THREADS_APP_ID" : "META_APP_ID",
      clientId: threadsAppId,
      uri: socialRedirectUri(origin, "threads"),
      console: "developers.facebook.com → Threads app → Redirect Callback URLs",
    });
  }
  if (has("SNAPCHAT_CLIENT_ID")) {
    targets.push({
      label: "Connect Snapchat",
      clientEnv: "SNAPCHAT_CLIENT_ID",
      clientId: process.env.SNAPCHAT_CLIENT_ID,
      uri: socialRedirectUri(origin, "snapchat"),
      console: "businesshelp.snapchat.com → Snap Kit → Redirect URIs",
    });
  }
  if (has("LINKEDIN_CLIENT_ID")) {
    targets.push({
      label: "Connect LinkedIn",
      clientEnv: "LINKEDIN_CLIENT_ID",
      clientId: process.env.LINKEDIN_CLIENT_ID,
      uri: socialRedirectUri(origin, "linkedin"),
      console: "developer.linkedin.com → Auth → Authorized redirect URLs",
    });
  }

  const xClientId = anyEnv("X_CLIENT_ID", "TWITTER_CLIENT_ID");
  if (xClientId) {
    targets.push({
      label: "Connect X",
      clientEnv: has("X_CLIENT_ID") ? "X_CLIENT_ID" : "TWITTER_CLIENT_ID",
      clientId: xClientId,
      uri: socialRedirectUri(origin, "x"),
      console: "developer.x.com → User authentication settings",
    });
  }

  return targets;
}

/**
 * Render the report as plain lines. Kept separate from console output so the
 * CLI script and the boot log stay byte-identical.
 */
export function formatRedirectReport(origin: string): string[] {
  const targets = oauthRedirectTargets(origin);
  if (targets.length === 0) {
    return ["[auth] No OAuth providers are configured — nothing to register."];
  }

  const lines: string[] = [`[auth] Public origin: ${origin}`, ""];
  for (const target of targets) {
    lines.push(`  ${target.label}`);
    lines.push(`    URI:    ${target.uri}`);
    lines.push(`    Client: ${target.clientEnv}${target.clientId ? ` = ${target.clientId}` : ""}`);
    lines.push(`    Where:  ${target.console}`);
    lines.push("");
  }
  lines.push("  If the origin changes (ngrok restart), every URI above changes with it.");
  lines.push("  Re-run `pnpm oauth:uris` after switching to a permanent domain.");
  return lines;
}

/**
 * Hosts that are usually *ephemeral* dev tunnels. Reserved ngrok domains use
 * the same suffixes, so this is advisory only — never an error.
 */
export function looksLikeTunnelHost(host: string): boolean {
  return [
    ".ngrok.io",
    ".ngrok-free.app",
    ".ngrok-free.dev",
    ".ngrok.dev",
    ".trycloudflare.com",
    ".loca.lt",
    ".localhost.run",
  ].some((suffix) => host.endsWith(suffix));
}
