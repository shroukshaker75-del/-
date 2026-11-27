import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

// ─── Feature 17: ffmpeg/yt-dlp command surface (server-only) ─────────────────
// Pure, injectable, unit-testable command builders plus thin async executors.
// The worker (and only the worker) runs these; the API just validates paths.
// Accurate-seek (-ss BEFORE -i) + -t duration, then a 9:16 vertical pass with
// scale→crop so the source is centered, never stretched.

export class ToolMissingError extends Error {
  constructor(tool: string) {
    super(`${tool} is not available on PATH — the worker needs it for video repurposing.`);
    this.name = "ToolMissingError";
  }
}

export interface ClipCutOptions {
  /** Absolute path of the source video. */
  input: string;
  /** Absolute path of the output mp4. */
  output: string;
  /** Clip start in ms. */
  startMs: number;
  /** Clip end in ms. */
  endMs: number;
  /** Target vertical dimensions (default 1080x1920). */
  width?: number;
  height?: number;
}

/** Builds the `ffmpeg` argv for one vertical clip cut (pure + testable). */
export function buildCutArgs(options: ClipCutOptions): string[] {
  const width = options.width ?? 1080;
  const height = options.height ?? 1920;
  const startSec = toSeconds(options.startMs);
  const durationSec = toSeconds(Math.max(options.endMs - options.startMs, 1000));
  const dimensions = `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1`;

  return [
    "-y",
    "-ss",
    startSec,
    "-i",
    options.input,
    "-t",
    durationSec,
    "-vf",
    dimensions,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "23",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-movflags",
    "+faststart",
    options.output,
  ];
}

/** Builds the `ffmpeg` argv for a duration probe via ffprobe (pure). */
export function buildProbeArgs(input: string): string[] {
  return [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=nw=1:nk=1",
    input,
  ];
}

/** Builds the `yt-dlp` argv for a best-available-formats mp4 download. */
export function buildYtDlpArgs(url: string, outputTemplate: string): string[] {
  return [
    "-f",
    "bv*+ba/b",
    "--merge-output-format",
    "mp4",
    "-o",
    outputTemplate,
    url,
  ];
}

/** Converts ms to a fixed 3-decimal seconds string (e.g. "12.345"). */
export function toSeconds(ms: number): string {
  return (ms / 1000).toFixed(3);
}

/**
 * True when the given executable exists on PATH (uses `where` on Windows,
 * `command -v` elsewhere) — the typed gate the worker checks before 503ing.
 */
export function isCommandAvailable(command: string): boolean {
  try {
    execFileSync(process.platform === "win32" ? "where" : "which", [command], {
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}

export interface FfprobeResult {
  /** Duration in ms (0 when the probe returned nothing usable). */
  durationMs: number;
}

/** Probes source-video duration with ffprobe (accepts the checked path). */
export async function probeDurationMs(
  input: string,
  ffprobePath: string = "ffprobe",
): Promise<number> {
  const args = buildProbeArgs(input);
  const output = await runTool(ffprobePath, args, "ffprobe", 30_000);
  const text = (output ?? "").trim();
  const seconds = Number.parseFloat(text);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(`Could not read duration for ${input} (ffprobe returned "${text}")`);
  }
  return Math.round(seconds * 1000);
}

/** Cuts one vertical clip with ffmpeg. Resolves with the output path. */
export async function cutClip(
  options: ClipCutOptions,
  ffmpegPath: string = "ffmpeg",
): Promise<string> {
  const args = buildCutArgs(options);
  await runTool(ffmpegPath, args, "ffmpeg", 300_000);
  if (!existsSync(options.output)) {
    throw new Error(`ffmpeg reported success but ${options.output} does not exist`);
  }
  return options.output;
}

/** Downloads a YouTube video to outputTemplate via yt-dlp. */
export async function downloadYouTube(
  url: string,
  outputTemplate: string,
  ytDlpPath: string = "yt-dlp",
): Promise<string> {
  const args = buildYtDlpArgs(url, outputTemplate);
  await runTool(ytDlpPath, args, "yt-dlp", 900_000);
  return outputTemplate.replaceAll("%(id)s", "*").replaceAll("%(ext)s", "*");
}

function runTool(
  command: string,
  args: string[],
  toolName: string,
  timeoutMs: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          const tail = (stderr?.toString() ?? "").trim().split("\n").slice(-4).join("\n");
          const message = `${toolName} failed (${error.code ?? "unknown"}): ${tail || (stdout?.toString() ?? "").trim()}`;
          const err = new Error(message);
          if (typeof error.code === "string") {
            (err as Error & { code?: string }).code = error.code;
          }
          reject(err);
          return;
        }
        resolve(stdout.toString());
      },
    );
  });
}