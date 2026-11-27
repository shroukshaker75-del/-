import type { NextConfig } from "next";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { normalizeAuthOrigin } from "./src/lib/public-origin";

const isDev = process.env.NODE_ENV === "development";

// ─── Repo-root .env preload (deterministic) ────────────────────────────────
// The app's keys (DATABASE_URL, NEXTAUTH_SECRET, REDIS_URL, …) live in the
// repo-root .env, but Next.js only loads .env files from apps/web. The old
// approach (instrumentation hook + cwd-relative candidates) flapped: depending
// on the launcher's cwd the file sometimes loaded and sometimes didn't, and
// the process ran half-configured (DB worked from a cached client while
// sessions silently broke — the exact split-brain F-004 was built to catch).
//
// This runs once in pure Node before anything else. It trusts neither cwd nor
// __dirname (both lie under bundlers/task wrappers): it walks up from the
// real cwd to the workspace root (marked by pnpm-workspace.yaml) and loads
// .env by absolute path. process.loadEnvFile never overrides real environment
// values, so deployed environments keep precedence.
function preloadRepoEnv(): void {
  try {
    let dir = resolve(process.cwd());
    for (let i = 0; i < 5; i++) {
      if (existsSync(join(dir, "pnpm-workspace.yaml"))) {
        const file = join(dir, ".env");
        if (existsSync(file)) {
          process.loadEnvFile(file);
          if (process.env.DATABASE_URL) {
            console.warn(`[env] repo-root .env loaded from ${file}`);
          }
          return;
        }
        console.warn("[env] workspace root has no .env — skipping preload");
        return;
      }
      const parent = dirname(dir);
      if (parent === dir) return;
      dir = parent;
    }
    console.warn("[env] workspace root not found — repo-root .env NOT loaded");
  } catch {
    // Missing/unreadable root .env (e.g. CI builds it from secrets) —
    // instrumentation still validates the boot-critical variables below.
  }
}
preloadRepoEnv();

// ─── OAuth origin normalisation (single source of truth) ────────────────────
// NEXTAUTH_URL and OAUTH_BASE_URL are DERIVED from APP_URL. They used to be
// hand-maintained in two files and drifted apart, which produced a permanent
// `redirect_uri_mismatch`: the Console held the tunnel URI while the app sent
// localhost. NextAuth v4 always trusts NEXTAUTH_URL over the request Host, so a
// stale value fails silently instead of falling back. Deriving both removes the
// class of bug entirely — see src/lib/public-origin.ts.
normalizeAuthOrigin();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // ESLint does not gate the build. It runs as its own CI step instead
  // (.github/workflows/ci.yml), so lint findings are visible and tracked
  // without a first deploy being blocked on 193 pre-existing style errors
  // (126 unused vars, 18 exhaustive-deps, 16 empty blocks, 15 <img> warnings).
  // Removing this line is the goal once that backlog is cleared.
  eslint: { ignoreDuringBuilds: true },
  // `next dev` and `next build`/`next start` both default to `.next`, so running
  // a dev server against a production checkout silently interleaves turbopack's
  // dev chunks with the built output. The result is a `.next` that is neither
  // valid to serve nor valid to rebuild (it grows into hundreds of MB, drags
  // dev-only bundles like playwright into the static dir, and `next start` ends
  // up serving a half-overwritten build). Give dev its own directory.
  distDir: isDev ? ".next-dev" : ".next",
  output: "standalone",
  outputFileTracingRoot: resolve(__dirname, "../.."),
  transpilePackages: ["@ai-marketing-os/db", "@ai-marketing-os/domain", "@ai-marketing-os/ai"],
  // pdf-parse (pdfjs-dist) must stay external — bundling it for the server
  // breaks its Node canvas/worker internals and text extraction silently fails.
  //
  // bullmq/ioredis/playwright must also stay external. Bundling them drags in
  // optional peers that don't resolve (e.g. bullmq's @valkey/valkey-glide) and
  // bloats the server bundle for no runtime benefit — all of them are already
  // plain Node requires resolved from node_modules.
  serverExternalPackages: [
    "pdf-parse",
    "bullmq",
    "ioredis",
    "playwright",
    "playwright-core",
    "@remotion/renderer",
  ],
  experimental: {
    // lucide-react ships ~1,500 icons behind one barrel. Without this, webpack
    // pulls the whole set into every chunk that touches the sidebar or any
    // page-level icon import. Rewrites barrel specifiers to deep imports so
    // only the icons actually referenced end up in the bundle.
    optimizePackageImports: ["lucide-react"],
  },
  images: {
    // Allow images from common media/CDN sources used across the app.
    remotePatterns: [
      { protocol: "https", hostname: "images.unsplash.com" },
      { protocol: "https", hostname: "pexels.com" },
      { protocol: "https", hostname: "images.pexels.com" },
      { protocol: "https", hostname: "via.placeholder.com" },
      { protocol: "https", hostname: "*.vercel.app" },
      { protocol: "https", hostname: "*.netlify.app" },
    ],
  },
  // Security headers (Phase 2 hardening). Static values only — nothing here
  // touches the database, so API latency is unaffected.
  //
  // CSP runs in Report-Only mode on purpose: Next.js injects inline scripts
  // and Turbopack dev needs 'unsafe-eval', so an enforcing policy written
  // blind would break the app. Violations report to /api/csp-report; the
  // e2e suite exercises every page, and Phase 4 flips this to enforcing once
  // the report stream is clean. HSTS is production-only (localhost is HTTP).
  async headers() {
    const security = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "SAMEORIGIN" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      {
        key: "Content-Security-Policy-Report-Only",
        value: [
          "default-src 'self'",
          "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob: https:",
          "font-src 'self' data:",
          "connect-src 'self' https: wss:",
          "frame-ancestors 'self'",
          "report-uri /api/csp-report",
        ].join("; "),
      },
    ];
    if (process.env.NODE_ENV === "production") {
      security.push({
        key: "Strict-Transport-Security",
        value: "max-age=63072000; includeSubDomains",
      });
    }
    return [{ source: "/:path*", headers: security }];
  },
};

export default nextConfig;
