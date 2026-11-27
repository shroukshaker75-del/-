// ─── Remotion bundle resolution (API routes only) ───────────────────────────
// bundle() must NEVER run inside an API route (Webpack-in-Webpack). The
// bundle is built once via `pnpm remotion:bundle` into out/remotion-bundle/
// and every render reuses it. Per-render inputs ride in as staged files
// under <bundle>/public/__serve__/ (see render.ts), never as bundle changes.

import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

export function resolveBundleDir(): string {
  const override = process.env.REMOTION_BUNDLE_DIR?.trim();
  if (override) return resolve(override);
  // Next.js serves from apps/web (dev and prod).
  return resolve(process.cwd(), "out", "remotion-bundle");
}

/** True when a prebuilt bundle directory exists and is non-empty. */
export function bundleAvailable(dir?: string): boolean {
  try {
    const target = dir ?? resolveBundleDir();
    if (!existsSync(target)) return false;
    return readdirSync(target).length > 0;
  } catch {
    return false;
  }
}

/** Staged-file root inside the bundle's public dir (served over HTTP). */
export function serveRoot(bundleDir: string): string {
  return join(bundleDir, "public", "__serve__");
}
