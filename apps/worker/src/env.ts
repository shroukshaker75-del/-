import { existsSync } from "node:fs";
import * as path from "node:path";

// ─── Repo-root .env loader ────────────────────────────────────────────────────
// The worker runs via `tsx watch src/index.ts` (cwd = apps/worker) and tsx does
// not auto-load .env files. Keys like GEMINI_API_KEY and DATABASE_URL live at the
// repo root, so load that file best-effort before anything touches them.
//
// NOTE: `__dirname` works here because this package compiles to CommonJS and
// tsx honors the tsconfig `module: commonjs`. In built output (dist/index.js)
// `__dirname` is apps/worker/dist, so `../../.env` resolves to the repo root.

export function loadRepoEnv(): void {
  // Load whenever any of the keys the worker needs is missing — a partially
  // inherited environment (e.g. DATABASE_URL set by the parent shell but no
  // GEMINI_API_KEY) must not skip loading the repo .env. TOKEN_ENCRYPTION_KEY
  // is included on purpose: the web app loads it from the repo .env, so the
  // worker must end up with the SAME key or it cannot decrypt what the web
  // app wrote.
  if (
    process.env.DATABASE_URL &&
    process.env.GEMINI_API_KEY &&
    process.env.REDIS_URL &&
    process.env.TOKEN_ENCRYPTION_KEY
  ) {
    return;
  }

  const candidates = [
    path.resolve(__dirname, "../../.env"),
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "../../.env"),
  ];

  for (const file of candidates) {
    try {
      if (existsSync(file) && typeof process.loadEnvFile === "function") {
        process.loadEnvFile(file);
        return;
      }
    } catch {
      // Keep trying other candidates; a missing/broken .env is not fatal here.
    }
  }
}