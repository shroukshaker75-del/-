// ─── Reusable video post-processing engine ───────────────────────────────────
// Shared by every video generator (Agnes, Pexels shorts, viral, …) for two
// jobs that otherwise got re-implemented per route:
//   1. Duration check (the "generate-to-fill engine"): ffprobe the returned
//      clip(s) so the route knows the real length, concatenate the takes into
//      one clip, and — when the user asked for a specific length — only trim
//      if the return exceeds the target by more than the allowed variance
//      (±10s). Anything within variance is "pushed up" as-is: no regenerating
//      for a close call, no blind repeating of the same clip. Filling a short
//      return is the *route's* job (it asks Agnes for a fresh take of the
//      remaining seconds), this engine just provides the composition + facts.
//   2. Bottom captions (the "transcript engine"): burn user text / a template
//      transcript into the bottom of the video as timed ASS subtitles, so the
//      user can caption the final clip without any TTS/Whisper pipeline.
// Both operate on an in-memory Buffer and return a processed Buffer, so any
// route can call them: concat attends → trim only if badly over → captions on
// the final composed clip → writeMediaFile().

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ffmpegExe,
  ffprobeExe,
  probedEncoderArgs,
  probeSubtitleFilter,
} from "./ffmpeg-encoder";

/**
 * Best-effort MIME sniff (JPEG/PNG/WebP). Fallbacks are safe defaults — this
 * only labels a data URI, it never validates the image for decoding.
 */
function imageMimeFromBytes(buffer: Buffer): string {
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return "image/jpeg";
  }
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return "image/png";
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("latin1") === "RIFF" &&
    buffer.subarray(8, 12).toString("latin1") === "WEBP"
  ) {
    return "image/webp";
  }
  return "image/png";
}

/**
 * Inline a local image as a base64 data URI so remote providers (Agnes) can
 * use it without ever having to reach our origin — this is what makes
 * img2video references work from a localhost dev box. Returns null when the
 * file is unreadable or too big to ship in a JSON body.
 */
export async function toImageDataUri(
  filePath: string,
  maxBytes = 7_500_000,
): Promise<string | null> {
  try {
    const size = await stat(filePath).then((s) => s.size);
    if (size <= 0 || size > maxBytes) return null;
    const buffer = await readFile(filePath);
    if (buffer.length === 0 || buffer.length > maxBytes) return null;
    return `data:${imageMimeFromBytes(buffer)};base64,${buffer.toString("base64")}`;
  } catch {
    return null;
  }
}

/** Subtitle burn-in style (Video-to-Reels styler, first option: real re-render). */
export interface SubtitleStyle {
  /** ASS font name (must exist on the renderer; falls back to Arial). */
  font?: string;
  /** Fill color as #rrggbb (default #ffffff). */
  fill?: string;
  /** Highlight / karaoke color as #rrggbb (default #ffd54a). */
  highlight?: string;
  /** Outline width in px (default 3). */
  stroke?: number;
  /** Animation preset label (karaoke = word highlight, word-pop = per-word pop, fade = plain). */
  animation?: "karaoke" | "word-pop" | "fade";
  /** Safe-area position (default lower-third). */
  position?: "lower-third" | "center" | "top";
}

export interface VideoPostProcessOptions {
  /** Requested clip length in seconds (0/undefined = keep the return as-is). */
  targetSeconds?: number;
  /** How many seconds the final length may differ from the target before we trim. */
  varianceSeconds?: number;
  /** Captions burned at the bottom of the video. Disabled when falsy. */
  captions?: {
    /** The transcript text to show as subtitles. */
    text: string;
    /** Optional burn-in style (defaults to the legacy bottom style). */
    style?: SubtitleStyle;
  };
}

export interface CaptionLine {
  startSeconds: number;
  endSeconds: number;
  text: string;
}

export interface VideoPostProcessResult {
  ok: boolean;
  buffer?: Buffer;
  /** Measured duration of the processed clip. */
  durationSeconds?: number;
  /** True when the composed clip was over the target+variance and got trimmed. */
  trimmed?: boolean;
  captions?: CaptionLine[];
  error?: string;
  message?: string;
}

/** When the composed length is within this many seconds of the target we accept
 *  it as-is instead of trimming or regenerating ("push it up"). */
export const DURATION_VARIANCE_SECONDS = 10;

interface Probed {
  durationSeconds: number;
  hasAudio: boolean;
  hasVideo: boolean;
  /** ffprobe codec_name of the first video stream (e.g. "h264", "mpeg4"). */
  videoCodec: string | null;
  /** Canvas dims — needed so browser playback doesn't warp/letterbox. */
  width: number;
  height: number;
}

/** Full probe of a file on disk: duration + streams + dimensions. */
export interface ProbedFile extends Probed {
  width: number;
  height: number;
  fps: number;
}

export async function probeVideoFile(filePath: string): Promise<ProbedFile> {
  const raw = await new Promise<string>((resolvePromise, reject) => {
    execFile(
      ffprobeExe(),
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-show_entries",
        "stream=codec_type,codec_name,width,height,avg_frame_rate",
        "-of",
        "json",
        filePath,
      ],
      { timeout: 60_000 },
      (error, stdout) => (error ? reject(error) : resolvePromise(stdout)),
    );
  });
  const parsed = JSON.parse(raw) as {
    format?: { duration?: string };
    streams?: { codec_type?: string; codec_name?: string; width?: number; height?: number; avg_frame_rate?: string }[];
  };
  const streams = parsed.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video");
  let fps = 30;
  if (video?.avg_frame_rate) {
    const [n, d] = video.avg_frame_rate.split("/").map(Number);
    if (n > 0 && d > 0) fps = n / d;
  }
  return {
    durationSeconds: Number(parsed.format?.duration ?? "0") || 0,
    hasVideo: streams.some((s) => s.codec_type === "video"),
    hasAudio: streams.some((s) => s.codec_type === "audio"),
    videoCodec: video?.codec_name ?? null,
    width: video?.width ?? 0,
    height: video?.height ?? 0,
    fps,
  };
}

/** Write one buffer to a temp path, probe it with ffprobe, return facts. */
export async function probeVideoBuffer(buffer: Buffer): Promise<Probed> {
  const dir = await mkdtemp(join(tmpdir(), "video-probe-"));
  try {
    const inputPath = join(dir, "in.mp4");
    await writeFile(inputPath, buffer);
    const raw = await new Promise<string>((resolvePromise, reject) => {
      execFile(
        ffprobeExe(),
        [
          "-v",
          "error",
          "-show_entries",
          "format=duration",
          "-show_entries",
          "stream=codec_type,codec_name,width,height",
          "-of",
          "json",
          inputPath,
        ],
        { timeout: 60_000 },
        (error, stdout) => (error ? reject(error) : resolvePromise(stdout)),
      );
    });
    const parsed = JSON.parse(raw) as {
      format?: { duration?: string };
      streams?: { codec_type?: string; codec_name?: string; width?: number; height?: number }[];
    };
    const streams = parsed.streams ?? [];
    const video = streams.find((s) => s.codec_type === "video");
    return {
      durationSeconds: Number(parsed.format?.duration ?? "0") || 0,
      hasVideo: video !== undefined,
      hasAudio: streams.some((s) => s.codec_type === "audio"),
      videoCodec: video?.codec_name ?? null,
      width: video?.width ?? 0,
      height: video?.height ?? 0,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ─── 1. Composition engine (concat + cap) ────────────────────────────────────

/**
 * H.264 + dimensions! Chrome/Safari only decode H.264, they letterbox/
 * pillarbox weirdly on odd canvas sizes (your "pixel looks wrong" complaint),
 * and they show a BLACK video for mpeg4/hevc. Diffusion takes (Agnes) arrive
 * as mpeg4 1088×832; concat/trim/captions can all stream-copy it straight
 * through. So: convert codec AND normalize to even, standard dimensions
 * (max 1920 long edge, 4-aligned) before anything downstream.
 */
export async function ensureBrowserCodec(buffer: Buffer): Promise<Buffer> {
  const probed = await probeVideoBuffer(buffer);
  if (!probed.hasVideo) return buffer;
  // Already H.264 with a 4-aligned canvas (what browsers decode without
  // letterboxing weirdness)? Nothing to do.
  const alreadyGood =
    probed.videoCodec === "h264" &&
    probed.width > 0 &&
    probed.height > 0 &&
    probed.width % 4 === 0 &&
    probed.height % 4 === 0;
  if (alreadyGood) return buffer;
  console.log(
    `[video-postprocess] normalize for browser: codec ${probed.videoCodec} → h264, ${probed.width}x${probed.height} → aligned`,
  );
  const dir = await mkdtemp(join(tmpdir(), "video-codec-"));
  try {
    const inputPath = join(dir, "in.mp4");
    const outputPath = join(dir, "out.mp4");
    await writeFile(inputPath, buffer);
    // Portrait (reels/shorts) → 1080x1920 box; landscape → 1920x1080 box.
    // Both are 4-aligned; force square pixels + 30fps so the mp4 plays
    // cleanly everywhere.
    const vertical = probed.height > probed.width;
    // increase → both dims meet/exceed crop target; then center-crop to the
    // standard box. `-2` keeps the scaled counterpart even.
    const vf = vertical
      ? "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30"
      : "scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,setsar=1,fps=30";
    await runFfmpeg(
      [
        "-y",
        "-v",
        "error",
        "-i",
        inputPath,
        "-vf",
        vf,
        ...(await probedEncoderArgs(23)),
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        outputPath,
      ],
      dir,
    );
    const out = await readFile(outputPath);
    if (out.length === 0) throw new Error("Codec/dimension conversion produced an empty file.");
    return out;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Concatenate video buffers (fresh takes from the same generator) into one mp4.
 *  Tries a stream copy first; falls back to a re-encode if codec params clash. */
export async function concatVideos(
  buffers: Buffer[],
): Promise<{ buffer: Buffer; durationSeconds: number }> {
  if (buffers.length === 0) {
    throw new Error("Concatenation needs at least one take — nothing was generated.");
  }
  if (buffers.length === 1) {
    const playable = await ensureBrowserCodec(buffers[0]);
    return {
      buffer: playable,
      durationSeconds: (await probeVideoBuffer(playable)).durationSeconds,
    };
  }
  const dir = await mkdtemp(join(tmpdir(), "video-concat-"));
  try {
    const parts: string[] = [];
    for (let i = 0; i < buffers.length; i += 1) {
      const partPath = join(dir, `part-${i}.mp4`);
      await writeFile(partPath, buffers[i]);
      parts.push(partPath);
    }
    const listPath = join(dir, "list.txt");
    await writeFile(
      listPath,
      parts.map((_p, i) => `file 'part-${i}.mp4'`).join("\n"),
      "utf-8",
    );
    const outputPath = join(dir, "out.mp4");
    const base = [
      "-y",
      "-v",
      "error",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      "list.txt",
      "-movflags",
      "+faststart",
      outputPath,
    ];
    try {
      await runFfmpeg([...base, "-c", "copy"], dir);
    } catch (copyError) {
      // Re-encode fallback merges streams that don't match byte-for-byte.
      // Encoder args are probed (libx264 → h264_mf → mpeg4) so minimal
      // ffmpeg builds without libx264 don't die on "-preset".
      await runFfmpeg(
        [
          "-y",
          "-v",
          "error",
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          "list.txt",
          "-map",
          "0:v:0",
          ...(await probedEncoderArgs(23)),
          "-map",
          "0:a:0?",
          "-c:a",
          "aac",
          "-b:a",
          "128k",
          "-movflags",
          "+faststart",
          outputPath,
        ],
        dir,
      );
      // ignore original error — fallback handled it.
      void copyError;
    }
    const outBuffer = await readFile(outputPath);
    if (outBuffer.length === 0) {
      throw new Error("Concatenation produced an empty file.");
    }
    // Stream-copy preserves the takes' codec (often mpeg4 from diffusion
    // models) — convert so browsers actually show picture instead of black.
    const playable = await ensureBrowserCodec(outBuffer);
    return {
      buffer: playable,
      durationSeconds: (await probeVideoBuffer(playable)).durationSeconds,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Trim a clip to at most targetSeconds (stream copy). Caps only — never extends. */
export async function trimToDuration(
  buffer: Buffer,
  targetSeconds: number,
): Promise<{ buffer: Buffer; durationSeconds: number }> {
  const probed = await probeVideoBuffer(buffer);
  if (targetSeconds <= 0 || probed.durationSeconds <= targetSeconds + 0.1) {
    return { buffer, durationSeconds: probed.durationSeconds };
  }
  const dir = await mkdtemp(join(tmpdir(), "video-trim-"));
  try {
    const inputPath = join(dir, "in.mp4");
    const outputPath = join(dir, "out.mp4");
    await writeFile(inputPath, buffer);
    await runFfmpeg(
      [
        "-y",
        "-v",
        "error",
        "-i",
        inputPath,
        "-t",
        targetSeconds.toFixed(2),
        "-c",
        "copy",
        "-movflags",
        "+faststart",
        outputPath,
      ],
      dir,
    );
    const outBuffer = await readFile(outputPath);
    if (outBuffer.length === 0) {
      throw new Error("Trim produced an empty file.");
    }
    return {
      buffer: outBuffer,
      durationSeconds: (await probeVideoBuffer(outBuffer)).durationSeconds,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ─── 2. Captions engine ──────────────────────────────────────────────────────

function assTimestamp(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const cs = Math.floor((clamped % 1000) / 10);
  const s = Math.floor(clamped / 1000) % 60;
  const m = Math.floor(clamped / 60_000) % 60;
  const h = Math.floor(clamped / 3_600_000);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function escapeAss(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/{/g, "\\{").replace(/}/g, "\\}");
}

/**
 * Splits transcript text into timed bottom lines. Reading-speed heuristic:
 * each line holds ≤6 words and stays up 1.5–4s; long transcripts just scroll
 * faster, short ones stretch to fill the whole clip.
 */
export function buildCaptionLines(
  text: string,
  durationSeconds: number,
): CaptionLine[] {
  const words = text
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/[\u200c\u200d]/g, "").trim())
    .filter((w) => w.length > 0);
  if (words.length === 0) return [];

  const rawLines: string[] = [];
  let current: string[] = [];
  for (const word of words) {
    current.push(word);
    const endsSentence = /[.!?"]$/.test(word);
    if (current.length >= 6 || (endsSentence && current.length >= 2)) {
      rawLines.push(current.join(" "));
      current = [];
    }
  }
  if (current.length > 0) {
    if (rawLines.length > 0 && current.length <= 2) {
      rawLines[rawLines.length - 1] =
        `${rawLines[rawLines.length - 1]} ${current.join(" ")}`;
    } else {
      rawLines.push(current.join(" "));
    }
  }

  const totalMs = Math.max(rawLines.length * 1200, durationSeconds * 1000);
  const each = Math.max(1500, Math.min(4000, totalMs / rawLines.length));

  const captions: CaptionLine[] = [];
  const leadInMs = 250;
  rawLines.forEach((line, index) => {
    const start = leadInMs + index * each;
    const end = index === rawLines.length - 1 ? totalMs : start + each;
    captions.push({
      startSeconds: Math.max(0, start / 1000),
      endSeconds: end / 1000,
      text: line,
    });
  });
  return captions;
}

function hexToAss(hex: string, alpha = "00"): string {
  const clean = hex.replace("#", "").trim();
  const m = /^([0-9a-fA-F]{6})$/.exec(clean);
  if (!m) return `&H${alpha}FFFFFF`;
  const rr = m[1].slice(0, 2);
  const gg = m[1].slice(2, 4);
  const bb = m[1].slice(4, 6);
  // ASS uses &HAABBGGRR.
  return `&H${alpha}${bb}${gg}${rr}`.toUpperCase();
}

function alignmentForPosition(position?: SubtitleStyle["position"]): number {
  if (position === "center") return 5;
  if (position === "top") return 8;
  return 2;
}

function marginVForPosition(position?: SubtitleStyle["position"]): number {
  if (position === "center") return 40;
  if (position === "top") return 220;
  return 320;
}

function buildCaptionsAss(captions: CaptionLine[], style?: SubtitleStyle): string {
  const font = (style?.font ?? "Arial").replace(/,/g, "").slice(0, 60) || "Arial";
  const fill = hexToAss(style?.fill ?? "#ffffff");
  const highlight = hexToAss(style?.highlight ?? "#ffd54a");
  const stroke = Math.max(0, Math.min(8, Math.round(style?.stroke ?? 3)));
  const alignment = alignmentForPosition(style?.position);
  const marginV = marginVForPosition(style?.position);
  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: 1080",
    "PlayResY: 1920",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Reel,${font},86,${fill},${highlight},&H80000000,&H80000000,-1,0,0,0,100,100,0,0,1,${stroke},1,${alignment},60,60,${marginV},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  const effect = style?.animation === "karaoke" || style?.animation === "word-pop" ? "Karaoke" : "";
  const events = captions.map((c) => {
    const body =
      style?.animation === "word-pop"
        ? c.text
            .split(/\s+/)
            .map((w) => `{\\kf40}${escapeAss(w)} `)
            .join("")
            .trim()
        : escapeAss(c.text).toUpperCase() === escapeAss(c.text) && c.text.length < 80
          ? escapeAss(c.text)
          : escapeAss(c.text);
    return `Dialogue: 0,${assTimestamp(c.startSeconds * 1000)},${assTimestamp(c.endSeconds * 1000)},Reel,,0,0,0,${effect},${body}`;
  });
  return [...header, ...events].join("\n");
}

/** Burn pre-timed caption lines (e.g. Whisper transcript) with a style. */
export async function burnAssCaptions(
  buffer: Buffer,
  captions: CaptionLine[],
  style?: SubtitleStyle,
): Promise<{ buffer: Buffer; captions: CaptionLine[] }> {
  if (captions.length === 0) return { buffer, captions: [] };
  const probed = await probeVideoBuffer(buffer);
  // Minimal ffmpeg builds without libass have neither ass nor subtitles —
  // burning is impossible, so return the footage untouched instead of
  // failing the whole render with "No such filter".
  const subFilter = await probeSubtitleFilter();
  if (!subFilter) {
    console.log("[video-postprocess] no ass/subtitles filter — skipping caption burn");
    return { buffer, captions: [] };
  }
  const dir = await mkdtemp(join(tmpdir(), "video-captions-"));
  try {
    const inputPath = join(dir, "in.mp4");
    const subsPath = join(dir, "subs.ass");
    const outputPath = join(dir, "out.mp4");
    await writeFile(inputPath, buffer);
    await writeFile(subsPath, buildCaptionsAss(captions, style), "utf-8");

    // NOTE: relative subtitle filename — absolute Windows paths carry a
    // drive-letter colon that the ass filter misparses. cwd is `dir`.
    const args = [
      "-y",
      "-v",
      "error",
      "-i",
      inputPath,
      "-vf",
      `${subFilter}=subs.ass`,
      "-map",
      "0:v:0",
      ...(await probedEncoderArgs(23)),
      "-movflags",
      "+faststart",
    ];
    if (probed.hasAudio) {
      args.push("-map", "0:a:0?", "-c:a", "aac", "-b:a", "128k");
    }
    args.push(outputPath);
    await runFfmpeg(args, dir);

    const outBuffer = await readFile(outputPath);
    if (outBuffer.length === 0) {
      throw new Error("Caption burn produced an empty file.");
    }
    return { buffer: outBuffer, captions };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Burn timed captions into the bottom of the clip (re-encodes the video track). */
export async function burnBottomCaptions(
  buffer: Buffer,
  text: string,
  style?: SubtitleStyle,
): Promise<{ buffer: Buffer; captions: CaptionLine[] }> {
  const probed = await probeVideoBuffer(buffer);
  const captions = buildCaptionLines(text, probed.durationSeconds);
  return burnAssCaptions(buffer, captions, style);
}

// ─── Orchestrator ────────────────────────────────────────────────────────────

/**
 * Full post-processing pipeline used by generators after they have composed
 * the clip (single take or concatenated takes): only trim when the result is
 * badly over the target (beyond varianceSeconds) — otherwise push it up — and
 * then burn bottom captions once on the final composed clip if requested.
 */
export async function finalizeVideo(
  buffer: Buffer,
  opts: VideoPostProcessOptions = {},
): Promise<VideoPostProcessResult> {
  try {
    // Browser-playable codec first: trim uses stream-copy and captions may be
    // off, either of which would pass an mpeg4 take straight through to a
    // black browser player. Normalize before anything else.
    let current = await ensureBrowserCodec(buffer);
    const variance = opts.varianceSeconds ?? DURATION_VARIANCE_SECONDS;
    let durationSeconds = (await probeVideoBuffer(current)).durationSeconds;
    let trimmed = false;

    if (
      opts.targetSeconds &&
      opts.targetSeconds > 0 &&
      durationSeconds > opts.targetSeconds + variance
    ) {
      const trimmedClip = await trimToDuration(current, opts.targetSeconds);
      current = trimmedClip.buffer;
      durationSeconds = trimmedClip.durationSeconds;
      trimmed = true;
    }

    let captions: CaptionLine[] | undefined;
    if (opts.captions?.text?.trim()) {
      const burned = await burnBottomCaptions(current, opts.captions.text, opts.captions.style);
      current = burned.buffer;
      captions = burned.captions;
      durationSeconds = (await probeVideoBuffer(current)).durationSeconds;
    }

    return {
      ok: true,
      buffer: current,
      durationSeconds,
      trimmed,
      ...(captions ? { captions } : {}),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      error: "VIDEO_POSTPROCESS_FAILED",
      message: message.slice(0, 500),
    };
  }
}

function runFfmpeg(args: string[], cwd: string): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    execFile(
      ffmpegExe(),
      args,
      { timeout: 600_000, cwd },
      (error, _stdout, stderr) => {
        if (error) {
          reject(new Error((stderr || error.message).toString().slice(0, 400)));
        } else {
          resolvePromise();
        }
      },
    );
  });
}

/** Counts words in a transcript (for UI hints). */
export function captionLineCount(text: string): number {
  return buildCaptionLines(text, 60).length;
}

/**
 * Cut an arbitrary [startSeconds, endSeconds] range out of a clip
 * (re-encoded for frame accuracy, faststart for streaming). Used by the
 * Reels Studio editor: the burned-in captions move with the pixels, so no
 * subtitle re-timing is needed.
 */
export async function trimClipRange(  buffer: Buffer,
  startSeconds: number,
  endSeconds: number,
): Promise<{ buffer: Buffer; durationSeconds: number }> {
  const dir = await mkdtemp(join(tmpdir(), "video-edit-"));
  try {
    const inputPath = join(dir, "in.mp4");
    const outputPath = join(dir, "out.mp4");
    await writeFile(inputPath, buffer);
    await runFfmpeg(
      [
        "-y",
        "-v",
        "error",
        "-ss",
        Math.max(0, startSeconds).toFixed(2),
        "-i",
        inputPath,
        "-to",
        Math.max(0, endSeconds - Math.max(0, startSeconds)).toFixed(2),
        ...(await probedEncoderArgs(20)),
        "-c:a",
        "aac",
        "-movflags",
        "+faststart",
        outputPath,
      ],
      dir,
    );
    const outBuffer = await readFile(outputPath);
    if (outBuffer.length === 0) {
      throw new Error("Trim produced an empty file.");
    }
    return {
      buffer: outBuffer,
      durationSeconds: (await probeVideoBuffer(outBuffer)).durationSeconds,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ─── Insert editing (cut at T, drop a clip between the halves) ───────────────
// Used by POST /api/media/video/ai-shorts/:id/insert. Every segment is
// normalized to 1080x1920 / 30fps / yuv420p + AAC stereo so the concat never
// hits stream mismatches, whatever the upload looks like.

const INSERT_WIDTH = 1080;
const INSERT_HEIGHT = 1920;

async function normalizeSegment(
  dir: string,
  inputPath: string,
  outputName: string,
  extraInputArgs: string[] = [],
): Promise<string> {
  const outputPath = join(dir, outputName);
  await runFfmpeg(
    [
      "-y",
      "-v",
      "error",
      ...extraInputArgs,
      "-i",
      inputPath,
      "-vf",
      `scale=${INSERT_WIDTH}:${INSERT_HEIGHT}:force_original_aspect_ratio=increase,crop=${INSERT_WIDTH}:${INSERT_HEIGHT},setsar=1,fps=30`,
      ...(await probedEncoderArgs(20)),
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-ac",
      "2",
      "-ar",
      "44100",
      "-movflags",
      "+faststart",
      outputPath,
    ],
    dir,
  );
  return outputPath;
}

/** Slice [fromSeconds, toSeconds ?? end] out of a clip, normalized for concat. */
export async function sliceSegment(
  buffer: Buffer,
  fromSeconds: number,
  toSeconds: number | null,
): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "video-slice-"));
  try {
    const inputPath = join(dir, "in.mp4");
    await writeFile(inputPath, buffer);
    const args =
      toSeconds === null
        ? ["-ss", Math.max(0, fromSeconds).toFixed(2)]
        : [
            "-ss",
            Math.max(0, fromSeconds).toFixed(2),
            "-to",
            Math.max(0.1, toSeconds - Math.max(0, fromSeconds)).toFixed(2),
          ];
    const outputPath = await normalizeSegment(dir, inputPath, "slice.mp4", args);
    const out = await readFile(outputPath);
    if (out.length === 0) throw new Error("Slice produced an empty file.");
    return out;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Turn a still image into a silent 9:16 clip of exactly durationSeconds. */
export async function imageToVideoClip(
  image: Buffer,
  durationSeconds: number,
): Promise<{ buffer: Buffer; durationSeconds: number }> {
  const clamped = Math.min(10, Math.max(1, durationSeconds));
  const dir = await mkdtemp(join(tmpdir(), "video-still-"));
  try {
    const inputPath = join(dir, "in.png");
    await writeFile(inputPath, image);
    // Silent stereo track so the part concats cleanly with sounding footage.
    const outputPath = join(dir, "still.mp4");
    await runFfmpeg(
      [
        "-y",
        "-v",
        "error",
        "-loop",
        "1",
        "-framerate",
        "30",
        "-i",
        inputPath,
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=44100:cl=stereo",
        "-t",
        clamped.toFixed(2),
        "-vf",
        `scale=${INSERT_WIDTH}:${INSERT_HEIGHT}:force_original_aspect_ratio=increase,crop=${INSERT_WIDTH}:${INSERT_HEIGHT},setsar=1,fps=30`,
        ...(await probedEncoderArgs(20)),
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-shortest",
        "-movflags",
        "+faststart",
        outputPath,
      ],
      dir,
    );
    const out = await readFile(outputPath);
    if (out.length === 0) throw new Error("Still-image clip produced an empty file.");
    return {
      buffer: out,
      durationSeconds: (await probeVideoBuffer(out)).durationSeconds || clamped,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Cut `base` at `atSeconds` and splice `middle` between the halves:
 * [0..at] + middle + [at..end]. All parts go through concatVideos, whose
 * re-encode fallback absorbs any residual mismatch.
 */
export async function insertClipAt(
  base: Buffer,
  atSeconds: number,
  middle: Buffer,
): Promise<{ buffer: Buffer; durationSeconds: number }> {
  const probed = await probeVideoBuffer(base);
  const total = probed.durationSeconds;
  if (!(total > 0)) throw new Error("Could not measure the base clip.");
  const at = Math.min(Math.max(0, atSeconds), total);
  const parts: Buffer[] = [];
  if (at > 0.15) parts.push(await sliceSegment(base, 0, at));
  parts.push(middle);
  if (total - at > 0.15) parts.push(await sliceSegment(base, at, null));
  return concatVideos(parts);
}
