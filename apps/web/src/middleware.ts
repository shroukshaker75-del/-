import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { computeAuthRequired } from "@/lib/auth-required";
import { isTrustedApiOrigin, SESSION_COOKIE_NAMES } from "@/lib/csrf-origin";
import { isApiBlocked, isRouteAllowed } from "@/lib/flags";

// Two independent jobs run here, in order:
//
// 1. Domain routing for hosted landing pages.
//    - Main app hosts (localhost, 127.0.0.1, *.vercel.app, tunnel domains, and
//      whatever host APP_URL names) pass through untouched: pages live at
//      /p/:slug as before.
//    - Any other hostname is a landing address: `<slug>.ROOT_DOMAIN` subdomains
//      and fully custom domains (shop.example.com) rewrite to /d/:host.
//
// 2. Session gate for the signed-in area, when AUTH_REQUIRED=true.
//
//    Kept separate from (1) on purpose: this runs on the Edge and cannot touch
//    the database, so it can only read the NextAuth session *cookie*. That is
//    enough to keep signed-out users off dashboard pages and send them to
//    /login, and it is NOT the security boundary — the real one is
//    `resolveOrgContext` / `requireUser` on every route handler, which
//    re-validates against the database. A forged cookie gets past this gate
//    and dies at the first API call. Treat it as a UX redirect, not a wall.
//
//    AUTH_REQUIRED stays opt-in during local development, but production fails
//    closed (via `computeAuthRequired`) unless ALLOW_ANONYMOUS_DEV=true.
//    Set AUTH_REQUIRED=true in production.

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Hosts that serve the app itself even though they are not localhost.
 *
 * A tunnel host (ngrok, Cloudflare, Fly, localhost.run) forwards to this dev
 * server, so it must NOT be rewritten to /d/:host — every page on the tunnel,
 * including /login and the post-payment redirect, would 404. Same for whatever
 * APP_URL names, which is what production deployments use to tell the app its
 * own public address.
 */
const TUNNEL_HOST_SUFFIXES = [
  ".ngrok.io",
  ".ngrok-free.dev",
  ".ngrok-free.app",
  ".ngrok.dev",
  ".trycloudflare.com",
  ".localhost.run",
  ".loca.lt",
  ".fly.dev",
];

function isAppHostName(host: string): boolean {
  if (!host || LOCAL_HOSTS.has(host) || host.endsWith(".vercel.app")) return true;
  if (TUNNEL_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;

  // Honour an explicitly configured public origin, so a deployment on its own
  // domain is never mistaken for a customer's landing domain.
  for (const key of ["APP_URL", "NEXT_PUBLIC_APP_URL", "NEXTAUTH_URL"]) {
    const configured = process.env[key]?.trim();
    if (!configured) continue;
    try {
      const configuredHost = new URL(configured).hostname.toLowerCase();
      if (configuredHost && (host === configuredHost || host.endsWith(`.${configuredHost}`))) {
        return true;
      }
    } catch {
      // Not a URL — skip it rather than failing the request.
    }
  }
  return false;
}

/** Paths a signed-out visitor may always reach (exact match). */
const PUBLIC_PATHS = new Set([
  "/",
  "/login",
  "/signup",
  "/onboarding",
  "/interview",
  "/lp",
  "/p",
  "/d",
  "/s",
]);

/** Path prefixes a signed-out visitor may reach below (e.g. /p/:slug). */
/* Kept separate from PUBLIC_PATHS on purpose: "/" must stay exact-only — a
   startsWith("/") prefix would make every dashboard page public. */
const PUBLIC_PREFIXES = ["/p", "/s", "/lp", "/d", "/onboarding", "/interview"];

function isPublicPath(pathname: string): boolean {
  if (PUBLIC_PATHS.has(pathname)) return true;
  return PUBLIC_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function isAuthRequired(): boolean {
  return computeAuthRequired();
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // ── 0. API CSRF / Origin guard ──────────────────────────────────────────
  // Runs before any landing-page rewrite. API routes never fall through to the
  // session redirect below: they must return a real status code, not HTML.
  if (pathname.startsWith("/api")) {
    const hasSessionCookie = SESSION_COOKIE_NAMES.some((name) => req.cookies.has(name));
    const verdict = isTrustedApiOrigin({
      method: req.method,
      pathname,
      origin: req.headers.get("origin"),
      referer: req.headers.get("referer"),
      host: req.headers.get("host"),
      secFetchSite: req.headers.get("sec-fetch-site"),
      hasSessionCookie,
      allowedOrigins: [
        process.env.OAUTH_BASE_URL,
        process.env.NEXTAUTH_URL,
        process.env.APP_URL,
        process.env.NEXT_PUBLIC_APP_URL,
      ],
    });
    if (!verdict.trusted) {
      return NextResponse.json({ error: "CSRF_ORIGIN_MISMATCH" }, { status: 403 });
    }
    if (isApiBlocked(pathname)) {
      return NextResponse.json({ error: "NOT_AVAILABLE_IN_DEMO" }, { status: 404 });
    }
    return NextResponse.next();
  }

  const host = (req.headers.get("host") || "").split(":")[0].toLowerCase();
  const isAppHost = !host || isAppHostName(host);

  // ── 1. Landing-page domain routing ──────────────────────────────────────
  if (!isAppHost) {
    const root = (process.env.LANDING_ROOT_DOMAIN || "").toLowerCase().replace(/^\./, "");
    if (!(root && (host === root || host === `www.${root}`))) {
      const url = req.nextUrl.clone();
      url.pathname = `/d/${host}`;
      return NextResponse.rewrite(url);
    }
  }

  // ── 2. MVP feature gate ─────────────────────────────────────────────────
  // Default-deny for the gated product surface: anything not on the allow
  // list in apps/web/src/lib/flags.ts is hidden and redirects to /home.
  //
  // Public paths are exempt — hosted landing pages (/p, /d, /lp, /s), auth
  // screens and the soft onboarding wizard must stay reachable for signed-out
  // visitors, exactly as before the gate existed.
  const isPublic = isPublicPath(pathname);
  const allowed = isPublic || isRouteAllowed(pathname);

  // ── 3. Session gate ─────────────────────────────────────────────────────
  // The gate above still applies when AUTH_REQUIRED is off, so local previews
  // match production behaviour instead of exposing the full product surface.
  if (!isAuthRequired() || !isAppHost) {
    if (!allowed) return NextResponse.redirect(new URL("/home", req.url));
    return NextResponse.next();
  }

  // API routes already returned above (section 0), so this gate only applies
  // to pages. They enforce their own auth and return a real status code —
  // redirecting a fetch to an HTML login page would be far harder to debug than
  // a 401.

  if (isPublic) return NextResponse.next();

  // Cookie presence only. NextAuth v4 with database sessions signs with
  // `next-auth.session-token` (and `__Secure-`/`__Host-` prefixed variants
  // over HTTPS). Presence — not validity — is the check; validity is the
  // database lookup every server component and route already does.
  const hasSessionCookie = SESSION_COOKIE_NAMES.some((name) => req.cookies.has(name));

  if (hasSessionCookie) {
    if (!allowed) return NextResponse.redirect(new URL("/home", req.url));
    return NextResponse.next();
  }

  const url = req.nextUrl.clone();
  // Preserve where they were going so login can send them back. A gated
  // destination is sent to /home instead of a route that would bounce again.
  url.pathname = "/login";
  url.search = "";
  url.searchParams.set("callbackUrl", allowed ? pathname : "/home");
  return NextResponse.redirect(url);
}

export const config = {
  // `/api/:path*` is included for the CSRF/Origin guard (section 0). The
  // negative lookahead still keeps every other API path out of the page gate.
  matcher: [
    "/api/:path*",
    "/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)",
  ],
};
