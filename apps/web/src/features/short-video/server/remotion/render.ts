// ─── Remotion local render wrapper (server-only) ────────────────────────────
// One prebuilt bundle (serveUrl), one render at a time per slot (concurrency
// gate so 1080x1920 renders never OOM a dev box), unique tmp outputs, staged
// inputs under <bundle>/public/__serve__/<jobId>/ cleaned up afterwards.
// Throws REMOTION_UNAVAILABLE when @remotion/renderer is not installed or no
// bundle exists — callers fall back to the legacy ffmpeg path.

import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bundleAvailable, resolveBundleDir, serveRoot } from "./bundle";

export class RemotionUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RemotionUnavailableError";
  }
}

export interface StagedFile {
  /** File name inside the job dir (sanitized on write). */
  name: string;
  data: Buffer;
}

export interface RenderRequest {
  compositionId: "reel-editor" | "longform-editor";
  /** Local files the composition needs (source clips). Staged per render. */
  files: StagedFile[];
  /** Build the final inputProps with serve: refs for each staged file. */
  mapProps: (refs: Record<string, string>) => Record<string, unknown>;
  timeoutMs?: number;
}

export interface RenderResult {
  outputPath: string;
  sizeBytes: number;
  durationInFrames: number;
  compositionId: string;
}

const MAX_SLOTS = 2;
let activeSlots = 0;
const waiters: (() => void)[] = [];

async function acquireSlot(): Promise<void> {
  if (activeSlots < MAX_SLOTS) {
    activeSlots += 1;
    return;
  }
  await new Promise<void>((resolve) => waiters.push(resolve));
  activeSlots += 1;
}

function releaseSlot(): void {
  activeSlots = Math.max(0, activeSlots - 1);
  const next = waiters.shift();
  if (next) next();
}

function sanitize(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "input.mp4";
  return base.replace(/[^a-zA-Z0-9_.-]/g, "") || "input.mp4";
}

export async function renderComposition(req: RenderRequest): Promise<RenderResult> {
  const bundleDir = resolveBundleDir();
  if (!bundleAvailable(bundleDir)) {
    throw new RemotionUnavailableError(
      `No Remotion bundle at ${bundleDir} — run "pnpm --filter @ai-marketing-os/web remotion:bundle" (after pnpm install), or set LEGACY_EDIT_ENGINE="true".`,
    );
  }
  let renderer: typeof import("@remotion/renderer");
  try {
    renderer = await import("@remotion/renderer");
  } catch {
    throw new RemotionUnavailableError(
      'The "@remotion/renderer" package is not installed — run "pnpm install", or set LEGACY_EDIT_ENGINE="true".',
    );
  }

  const jobId = randomUUID().replace(/-/g, "").slice(0, 16);
  const jobDir = join(serveRoot(bundleDir), jobId);
  const outDir = join(tmpdir(), `remotion-render-${jobId}`);
  const outputPath = join(outDir, "out.mp4");
  await acquireSlot();
  try {
    await mkdir(jobDir, { recursive: true });
    await mkdir(outDir, { recursive: true });
    const refs: Record<string, string> = {};
    for (const file of req.files) {
      const safe = sanitize(file.name);
      await writeFile(join(jobDir, safe), file.data);
      refs[file.name] = `serve:${jobId}/${safe}`;
    }
    const inputProps = req.mapProps(refs);

    const composition = await renderer.selectComposition({
      serveUrl: bundleDir,
      id: req.compositionId,
      inputProps,
    });
    await renderer.renderMedia({
      composition,
      serveUrl: bundleDir,
      codec: "h264",
      outputLocation: outputPath,
      inputProps,
      concurrency: 2,
      timeoutInMilliseconds: req.timeoutMs ?? 15 * 60_000,
      logLevel: "error",
    });
    const { stat } = await import("node:fs/promises");
    const sizeBytes = (await stat(outputPath)).size;
    if (sizeBytes === 0) throw new Error("Remotion rendered an empty file");
    return { outputPath, sizeBytes, durationInFrames: composition.durationInFrames, compositionId: req.compositionId };
  } finally {
    releaseSlot();
    await rm(jobDir, { recursive: true, force: true });
  }
}

/** Remove a render's tmp output dir (call after the bytes are persisted). */
export async function cleanupRender(outputPath: string): Promise<void> {
  try {
    const { dirname } = await import("node:path");
    const dir = dirname(outputPath);
    if (dir.includes("remotion-render-")) await rm(dir, { recursive: true, force: true });
  } catch {
    // best-effort
  }
}
