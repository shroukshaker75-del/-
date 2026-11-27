import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { computeAuthRequired } from "@/server/auth/auth-required";
import { isTrustedApiOrigin, SESSION_COOKIE_NAMES } from "@/server/security/csrf-origin";
import { isApiBlocked, isRouteAllowed } from "@/shared/config/features";

/** Paths a signed-out visitor may always reach (exact match). */
const PUBLIC_PATHS = new Set([
  "/",
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/onboarding",
  "/interview",
]);

/** Path prefixes a signed-out visitor may reach below (e.g. /p/:slug). */
/* Kept separate from PUBLIC_PATHS on purpose: "/" must stay exact-only — a
   startsWith("/") prefix would make every dashboard page public. */
const PUBLIC_PREFIXES = ["/onboarding", "/interview"];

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
  // API transport guards run before page authentication. API routes never fall through to the
  // session redirect below: they must return a real status code, not HTML.
  if (pathname.startsWith("/api")) {
    const contentLength = Number(req.headers.get("content-length") ?? 0);
    const maxLength = req.headers.get("content-type")?.includes("multipart/form-data") ? 100 * 1_048_576 : 1_048_576;
    if (contentLength > maxLength) return NextResponse.json({ error: "PAYLOAD_TOO_LARGE" }, { status: 413 });
    const hasSessionCookie = req.cookies.getAll().some(cookie => SESSION_COOKIE_NAMES.some(name => cookie.name === name || cookie.name.startsWith(`${name}.`)));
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

  const isAppHost = true;

  // 2. Standalone feature gate ─────────────────────────────────────────────────
  // Default-deny for the gated product surface: anything not on the allow
  // list in apps/web/src/shared/config/features.ts is hidden and redirects to /home.
  //
  // Public authentication and interview paths are explicitly exempt.
  const isPublic = isPublicPath(pathname);
  const allowed = isPublic || isRouteAllowed(pathname);

  // ── 3. Session gate ─────────────────────────────────────────────────────
  if (!isAuthRequired() || !isAppHost) {
    if (!allowed) return NextResponse.redirect(new URL("/content", req.url));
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
  const hasSessionCookie = req.cookies.getAll().some(cookie => SESSION_COOKIE_NAMES.some(name => cookie.name === name || cookie.name.startsWith(`${name}.`)));

  if (hasSessionCookie) {
    if (!allowed) return NextResponse.redirect(new URL("/content", req.url));
    return NextResponse.next();
  }

  const url = req.nextUrl.clone();
  // Preserve where they were going so login can send them back. A gated
  // destination is sent to /home instead of a route that would bounce again.
  url.pathname = "/login";
  url.search = "";
  url.searchParams.set("callbackUrl", allowed ? pathname : "/content");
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
