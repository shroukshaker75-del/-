import { execFile } from "node:child_process";

// ─── Shared ffmpeg capability probe ─────────────────────────────────────────
// Minimal Windows ffmpeg builds (no libx264, no libass) used to kill whole
// renders with "Unrecognized option 'preset'" / "No such filter: 'ass'".
// Every engine that re-encodes must probe once and pick args the local
// binary actually supports: libx264 → h264_mf (MediaFoundation) → mpeg4.

export type VideoEncoder = "libx264" | "h264_mf" | "mpeg4";
export type SubtitleFilter = "ass" | "subtitles" | null;

/**
 * ffmpeg/ffprobe binary resolution. The PATH default can hit a minimal build
 * (no libass) — FFMPEG_PATH / FFPROBE_PATH pin the full gyan.dev build.
 */
export function ffmpegExe(): string {
  return process.env.FFMPEG_PATH?.trim() || "ffmpeg";
}
export function ffprobeExe(): string {
  return process.env.FFPROBE_PATH?.trim() || "ffprobe";
}

export interface FfmpegCaps {
  encoder: VideoEncoder;
  subFilter: SubtitleFilter;
}

let capsCache: FfmpegCaps | null = null;

function runFfmpegQuery(args: string[]): Promise<string> {
  return new Promise((resolvePromise) => {
    execFile(ffmpegExe(), args, { timeout: 30_000 }, (error, stdout, stderr) => {
      resolvePromise(`${stdout ?? ""}\n${stderr ?? ""}`);
    });
  });
}

/** Probe once per process; every engine shares the cached result. */
export async function probeFfmpegCaps(): Promise<FfmpegCaps> {
  if (capsCache) return capsCache;
  const [encoders, filters] = await Promise.all([
    runFfmpegQuery(["-encoders"]),
    runFfmpegQuery(["-filters"]),
  ]);
  const has = (text: string, token: string): boolean =>
    text.split("\n").some((line) => line.includes(token));
  const encoder: VideoEncoder = has(encoders, "libx264")
    ? "libx264"
    : has(encoders, "h264_mf")
      ? "h264_mf"
      : "mpeg4";
  const filterLines = filters.split("\n");
  // Match libass filters precisely (lines look like " TSC ass ...").
  const assPresent = filterLines.some((line) => /^\s*[A-Z.]+\s+ass\s/.test(line));
  const subtitlesPresent = filterLines.some((line) =>
    /^\s*[A-Z.]+\s+subtitles\s/.test(line),
  );
  const subFilter: SubtitleFilter = assPresent
    ? "ass"
    : subtitlesPresent
      ? "subtitles"
      : null;
  capsCache = { encoder, subFilter };
  console.log(
    `[ffmpeg] caps encoder=${encoder} subFilter=${subFilter ?? "none"}`,
  );
  return capsCache;
}

export async function probeVideoEncoder(): Promise<VideoEncoder> {
  return (await probeFfmpegCaps()).encoder;
}

export async function probeSubtitleFilter(): Promise<SubtitleFilter> {
  return (await probeFfmpegCaps()).subFilter;
}

/**
 * Encoding args the probed binary supports. libx264 gets -preset/-crf;
 * MediaFoundation H.264 and mpeg4 take no -preset/-crf (quality via bitrate),
 * which is exactly what "Unrecognized option 'preset'" was complaining about.
 */
export function videoEncoderArgs(
  encoder: VideoEncoder,
  crf = 23,
): string[] {
  if (encoder === "libx264") {
    return [
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      String(crf),
      "-pix_fmt",
      "yuv420p",
    ];
  }
  if (encoder === "h264_mf") {
    // MediaFoundation H.264: no -preset/-crf; quality via bitrate.
    return ["-c:v", "h264_mf", "-b:v", "5M", "-pix_fmt", "yuv420p"];
  }
  return ["-c:v", "mpeg4", "-b:v", "6M", "-pix_fmt", "yuv420p"];
}

/** One-liner for call sites: probe (cached) + args in a single await. */
export async function probedEncoderArgs(crf = 23): Promise<string[]> {
  return videoEncoderArgs(await probeVideoEncoder(), crf);
}
