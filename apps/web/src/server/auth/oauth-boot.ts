/**
 * Boot-time OAuth origin guard.
 *
 * Runs once per server instance (Node runtime only) and does three things:
 *
 *   1. Forces NEXTAUTH_URL / OAUTH_BASE_URL to APP_URL's origin, so the two
 *      callback bases can never drift apart again.
 *   2. Remembers the origin in a gitignored marker file and warns loudly when
 *      it changes — the signature failure mode of a free ngrok tunnel, where a
 *      restart silently invalidates every URI registered in the provider
 *      console.
 *   3. Prints the exact redirect URIs to register, per OAuth client, so nobody
 *      has to guess which of two Google clients a callback belongs to.
 *
 * Imported dynamically from instrumentation.ts so Edge compilation never sees
 * the node:fs dependency.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  formatRedirectReport,
  looksLikeTunnelHost,
  normalizeAuthOrigin,
} from "./public-origin";

/** Gitignored marker holding the last origin this checkout booted with. */
const MARKER_FILE = ".oauth-origin";

/**
 * Anchor the marker to the web app directory (the one holding next.config.ts)
 * rather than the process cwd. Next can be launched from the repo root, from
 * apps/web, or by a task wrapper — a cwd-relative marker would land in three
 * different places and the drift check would silently never fire.
 */
function markerPath(): string {
  let dir = process.cwd();
  for (let i = 0; i < 5; i++) {
    if (existsSync(join(dir, "next.config.ts"))) {
      return join(dir, MARKER_FILE);
    }
    // Launched from the repo root rather than apps/web.
    const appDir = join(dir, "apps", "web");
    if (existsSync(join(appDir, "next.config.ts"))) {
      return join(appDir, MARKER_FILE);
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return join(process.cwd(), MARKER_FILE);
}

function readMarker(): string | null {
  try {
    return readFileSync(markerPath(), "utf8").trim() || null;
  } catch {
    return null;
  }
}

function writeMarker(origin: string): void {
  try {
    writeFileSync(markerPath(), `${origin}\n`, "utf8");
  } catch {
    // Read-only filesystem (serverless, container) — the warning below is
    // best-effort telemetry, never a reason to fail boot.
  }
}

export function bootOAuthOrigin(): void {
  const resolved = normalizeAuthOrigin();

  if (!resolved) {
    console.warn(
      "[auth] APP_URL is not set, so NEXTAUTH_URL / OAUTH_BASE_URL cannot be derived. " +
        "OAuth sign-in and social connections will fail with redirect_uri_mismatch " +
        "unless both are set by hand to the same public origin.",
    );
    return;
  }

  const isDev = process.env.NODE_ENV !== "production";

  // ── Origin drift: the "it changed again" alarm ────────────────────────────
  // A rotating tunnel subdomain is invisible until a provider rejects the
  // callback. Comparing against the last boot makes it a startup message.
  if (isDev) {
    const previous = readMarker();
    if (previous && previous !== resolved.origin) {
      console.warn("");
      console.warn("  ──────────────────────────────────────────────────────────────");
      console.warn("   OAUTH ORIGIN CHANGED — registered callback URIs are stale");
      console.warn("  ──────────────────────────────────────────────────────────────");
      console.warn(`   was: ${previous}`);
      console.warn(`   now: ${resolved.origin}`);
      console.warn("   Update every provider console listed below, then retry sign-in.");
      console.warn("   To stop this permanently, reserve a static tunnel domain and");
      console.warn("   set APP_URL to it (see docs/oauth-redirect-uris.md).");
      console.warn("");
    }
    writeMarker(resolved.origin);
  }

  if (looksLikeTunnelHost(resolved.host)) {
    console.info(
      `[auth] Public origin is a tunnel host (${resolved.host}). ` +
        "Free ngrok subdomains rotate on restart; only a reserved static domain " +
        "keeps the redirect URIs below stable.",
    );
  }

  // Full URI report is a development aid. Production is configured once and
  // does not need the noise on every cold start.
  if (isDev || process.env.AUTH_DEBUG_OAUTH === "true") {
    for (const line of formatRedirectReport(resolved.origin)) {
      console.info(line);
    }
  }
}
