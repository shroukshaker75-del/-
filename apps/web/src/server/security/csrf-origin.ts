// ─── CSRF / Origin guard for cookie-authenticated API mutations ─────────────
// Edge-safe by design: no node:crypto, no database, no I/O. It only reads
// request headers and environment-provided allowed origins.
//
// Threat model: a cross-site page can make the browser send a request with the
// victim's NextAuth session cookie. SameSite=Lax already blocks most of these,
// but Lax is not a guarantee (older browsers, same-site subdomain attackers,
// and form posts to top-level navigations). This guard adds a cheap second
// layer: a mutating API request that carries a session cookie must prove it
// came from one of our own origins.
//
// It deliberately does NOT block requests without a session cookie. Public
// capture endpoints, webhooks, provider callbacks and server-to-server callers
// authenticate some other way (route-level checks still apply).

/** NextAuth v4 database-session cookie names, including HTTPS variants. */
export const SESSION_COOKIE_NAMES = [
  "next-auth.session-token",
  "__Secure-next-auth.session-token",
  "__Host-next-auth.session-token",
] as const;

const MUTATING_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

/**
 * Paths that are never subject to the Origin check.
 *
 * - `/api/auth/*`          NextAuth has its own CSRF token.
 * - `/api/webhooks/*`      Provider-signed server-to-server callbacks.
 * - `/api/csp-report`      Browser CSP reports (no cookie, but noisy).
 * - `/api/infra/*`         Monitor/QA endpoints (booleans only, no auth).
 * - `/api/landing-pages/*\/capture`  Public hosted-page form.
 * - `/api/automations/trigger`       Worker-authenticated (x-worker-secret).
 * - `/api/social-accounts/oauth/*\/callback`  Provider redirect (no cookie use).
 */
export function isExemptApiPath(pathname: string): boolean {
  const path = pathname.split("?")[0] ?? pathname;
  if (path === "/api/auth" || path.startsWith("/api/auth/")) return true;
  if (path.startsWith("/api/webhooks/")) return true;
  if (path === "/api/csp-report") return true;
  if (path.startsWith("/api/infra/")) return true;
  if (/^\/api\/landing-pages\/[^/]+\/capture$/.test(path)) return true;
  if (path === "/api/automations/trigger") return true;
  if (/^\/api\/social-accounts\/oauth\/[^/]+\/callback$/.test(path)) return true;
  return false;
}

/** Normalize a host header or absolute URL to `hostname[:port]`, dropping
 * default ports so `https://app.example.com` and `app.example.com` match. */
function normalizeHost(value: string | null | undefined): string | null {
  if (!value) return null;
  const raw = value.trim().toLowerCase();
  if (!raw || raw === "null") return null;
  try {
    const url = new URL(raw.includes("://") ? raw : `http://${raw}`);
    const host = url.hostname.replace(/\.$/, "");
    if (!host) return null;
    if (url.port && url.port !== "80" && url.port !== "443") return `${host}:${url.port}`;
    return host;
  } catch {
    return null;
  }
}

export interface CsrfOriginInput {
  method: string;
  pathname: string;
  origin?: string | null;
  referer?: string | null;
  host?: string | null;
  secFetchSite?: string | null;
  hasSessionCookie: boolean;
  /** Public origins that are allowed to call the app (env-provided). */
  allowedOrigins?: Array<string | null | undefined>;
}

export interface CsrfOriginVerdict {
  trusted: boolean;
  reason?: string;
}

/**
 * Pure Origin/Referer decision for a single API request.
 *
 * Order:
 * 1. Non-mutating → trusted.
 * 2. Exempt path → trusted.
 * 3. No session cookie → trusted (public / server-to-server).
 * 4. Origin host must match the request host or a configured origin.
 * 5. Otherwise Referer host must match.
 * 6. Otherwise only same-origin / none / absent `Sec-Fetch-Site` is trusted.
 */
export function isTrustedApiOrigin(input: CsrfOriginInput): CsrfOriginVerdict {
  const method = (input.method || "").trim().toUpperCase();
  if (!MUTATING_METHODS.has(method)) return { trusted: true, reason: "non-mutating" };

  const pathname = input.pathname.split("?")[0] ?? input.pathname;
  if (isExemptApiPath(pathname)) return { trusted: true, reason: "exempt" };
  if (!input.hasSessionCookie) return { trusted: true, reason: "no-session-cookie" };

  const allowedHosts = new Set<string>();
  const requestHost = normalizeHost(input.host);
  if (requestHost) allowedHosts.add(requestHost);
  for (const candidate of input.allowedOrigins ?? []) {
    const normalized = normalizeHost(candidate);
    if (normalized) allowedHosts.add(normalized);
  }

  const rawOrigin = input.origin?.trim();
  if (rawOrigin) {
    const originHost = normalizeHost(rawOrigin);
    // An unparseable Origin ("null", garbage) is never same-origin.
    if (!originHost) return { trusted: false, reason: "origin-unparseable" };
    if (allowedHosts.has(originHost)) return { trusted: true, reason: "origin-match" };
    return { trusted: false, reason: "origin-mismatch" };
  }

  const rawReferer = input.referer?.trim();
  if (rawReferer) {
    const refererHost = normalizeHost(rawReferer);
    if (refererHost && allowedHosts.has(refererHost)) {
      return { trusted: true, reason: "referer-match" };
    }
    if (refererHost) return { trusted: false, reason: "referer-mismatch" };
    // Unparseable Referer falls through to the Sec-Fetch-Site rule.
  }

  const site = (input.secFetchSite ?? "").trim().toLowerCase();
  if (!site || site === "same-origin" || site === "none") {
    return { trusted: true, reason: "no-origin-same-site" };
  }
  return { trusted: false, reason: "cross-site" };
}
