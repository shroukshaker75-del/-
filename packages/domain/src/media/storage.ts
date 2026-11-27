import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import * as path from "node:path";

// ─── Server-only media file storage (Features 14 + 15) ──────────────────────
// Generated media (and uploads) live on disk under MEDIA_STORAGE_DIR (default
// <repo>/storage/media where <repo> is the workspace root containing
// pnpm-workspace.yaml), one folder per organization, and are served through
// the org-scoped streaming route GET /api/media/file/:id — no public/ writes,
// no base64 in the database. Exported from the main barrel only (like the
// scraper split): the client barrel must stay browser-safe.
// NOTE: the default MUST be derived from the workspace root, not process.cwd()
// — the web app and the worker run with different cwds and must still share
// one storage tree for write-then-stream flows.

/** Workspace root (the directory that owns pnpm-workspace.yaml). */
export function mediaWorkspaceRoot(): string {
  // Prefer the process working directory: bundlers (Next.js Turbopack) may
  // rewrite __dirname to a virtual path, which previously sent files to a
  // phantom E:\ROOT tree. Both `pnpm dev` (repo root) and the worker (a repo
  // subfolder) resolve the marker by walking up from cwd.
  const candidates = [process.cwd(), path.dirname(__dirname)];
  for (const start of candidates) {
    let dir = start;
    for (let i = 0; i < 8; i += 1) {
      if (existsSync(path.join(dir, "pnpm-workspace.yaml"))) return dir;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  // Fallback for layouts without the marker: data is stored one level below
  // the packages/domain package regardless.
  return path.resolve(__dirname, "../../..");
}
 /**
 * Root directory for all stored media files. Honors MEDIA_STORAGE_DIR
 * (absolute, or resolved against the workspace root) and otherwise defaults
 * to <workspaceRoot>/storage/media so every process shares the same tree.
 */
export function mediaStorageDir(): string {
  const configured = process.env.MEDIA_STORAGE_DIR?.trim();
  if (configured) return path.resolve(mediaWorkspaceRoot(), configured);
  return path.join(mediaWorkspaceRoot(), "storage", "media");
}

/** Absolute path for one stored media file (org folder + id + extension). */
export function resolveMediaFilePath(
  organizationId: string,
  id: string,
  ext: string,
): string {
  return path.join(mediaStorageDir(), organizationId, `${id}.${ext}`);
}

/**
 * Writes one media file to the org's storage folder and returns its absolute
 * path plus the streaming URL the caller should persist.
 */
export async function writeMediaFile(
  organizationId: string,
  id: string,
  ext: string,
  data: Buffer,
): Promise<{ filePath: string; url: string }> {
  const filePath = resolveMediaFilePath(organizationId, id, ext);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, data);
  return { filePath, url: `/api/media/file/${id}` };
}