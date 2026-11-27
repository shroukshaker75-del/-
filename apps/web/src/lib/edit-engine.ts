// ─── Edit Studio engine (YouTuber auto-editor) ─────────────────────────────────
// File-based ffmpeg editing ops for long-form uploads:
//   1. Silence detection (silencedetect) → keep-segments → removal.
//   2. Range trim (keep-only) / section removal (cut-out).
//   3. B-roll from Pexels: full-screen insert (timeline grows) or
//      picture-in-picture overlay (timeline unchanged, main audio untouched —
//      the "cutaway while he keeps talking" effect).
//   4. Timeline remap: every structural op is a keep-segment list and every
//      insert is a shift, so Whisper transcript segments are re-timed through
//      the exact same transforms before captions are burned. Captions always
//      match the final timeline — never the original.
// All steps re-encode (veryfast) for frame accuracy; long videos take minutes,
// so routes run this in the background and poll.

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TranscriptSegment } from "@ai-marketing-os/domain";
import {
  burnAssCaptions,
  burnBottomCaptions,
  probeVideoFile,
  type CaptionLine,
  type SubtitleStyle,
} from "./video-postprocess";
import {
  downloadPexelsFile,
  pexelsConfigured,
  pickFile,
  searchPexels,
} from "./pexels-shorts";
import { probedEncoderArgs, ffmpegExe } from "./ffmpeg-encoder";

export interface Silence {
  start: number;
  end: number;
}

export interface KeepSeg {
  start: number;
  end: number;
}

export interface SilenceOptions {
  /** Noise floor in dB (e.g. -35 aggressive … -50 gentle). Default -40. */
  noiseDb?: number;
  /** Minimum silence length in seconds to cut. Default 0.8. */
  minDuration?: number;
  /** Seconds of breathing room kept around speech. Default 0.15. */
  padding?: number;
}

export const SILENCE_PRESETS: Record<string, Required<SilenceOptions> & { label: string }> = {
  aggressive: { label: "Aggressive (gaps ≥ 0.5s)", noiseDb: -35, minDuration: 0.5, padding: 0.1 },
  balanced: { label: "Balanced (gaps ≥ 0.8s)", noiseDb: -40, minDuration: 0.8, padding: 0.15 },
  gentle: { label: "Gentle (gaps ≥ 1.2s)", noiseDb: -45, minDuration: 1.2, padding: 0.25 },
};

function runFfmpeg(args: string[], cwd: string, timeout = 900_000): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    execFile(ffmpegExe(), args, { timeout, cwd }, (error, _stdout, stderr) => {
      if (error) {
        reject(new Error((stderr || error.message).toString().slice(0, 400)));
      } else {
        resolvePromise();
      }
    });
  });
}

/**
 * Detect silent spans with ffmpeg silencedetect. Returns [] for silent-free
 * audio or files without an audio track (never throws for those cases).
 */
export async function detectSilences(
  filePath: string,
  opts: SilenceOptions = {},
): Promise<{ silences: Silence[]; durationSeconds: number; hasAudio: boolean }> {
  const probed = await probeVideoFile(filePath);
  if (!probed.hasAudio) {
    return { silences: [], durationSeconds: probed.durationSeconds, hasAudio: false };
  }
  const noiseDb = opts.noiseDb ?? -40;
  const minDuration = opts.minDuration ?? 0.8;
  const stderr = await new Promise<string>((resolvePromise) => {
    execFile(
      ffmpegExe(),
      [
        "-hide_banner",
        "-i",
        filePath,
        "-af",
        `silencedetect=noise=${noiseDb}dB:d=${minDuration}`,
        "-f",
        "null",
        "-",
      ],
      { timeout: 600_000 },
      (_error, _stdout, err) => resolvePromise(String(err ?? "")),
    );
  });
  const silences: Silence[] = [];
  let openStart: number | null = null;
  for (const line of stderr.split("\n")) {
    const startMatch = /silence_start:\s*([0-9.]+)/.exec(line);
    if (startMatch) {
      openStart = Number(startMatch[1]);
      continue;
    }
    const endMatch = /silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)/.exec(line);
    if (endMatch && openStart !== null) {
      const end = Number(endMatch[1]);
      if (end > openStart) silences.push({ start: openStart, end });
      openStart = null;
    }
  }
  // Trailing silence with no end marker runs to EOF.
  if (openStart !== null && probed.durationSeconds > openStart) {
    silences.push({ start: openStart, end: probed.durationSeconds });
  }
  return { silences, durationSeconds: probed.durationSeconds, hasAudio: true };
}

/**
 * Speech pauses from transcript timings: every span where nobody talks —
 * leading dead air, gaps between lines, trailing dead air. This is what
 * "silence" means to an editor, and unlike dB-threshold silencedetect it
 * works on noisy phone footage where the room never drops below -40dB.
 */
export function speechPauses(
  segments: TranscriptSegment[],
  minDuration = 0.8,
  totalDuration?: number,
): Silence[] {
  const ordered = [...segments]
    .filter((s) => Number.isFinite(s.startMs) && Number.isFinite(s.endMs) && s.endMs > s.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  const pauses: Silence[] = [];
  let cursor = 0;
  for (const seg of ordered) {
    const gapStart = Math.max(cursor, 0);
    const gapEnd = seg.startMs / 1000;
    if (gapEnd - gapStart >= minDuration) pauses.push({ start: gapStart, end: gapEnd });
    cursor = Math.max(cursor, seg.endMs / 1000);
  }
  if (totalDuration !== undefined && totalDuration - cursor >= minDuration) {
    pauses.push({ start: cursor, end: totalDuration });
  }
  return pauses;
}

/** Invert silences into keep-segments, padded + clamped + merged. */
export function keepSegmentsFor(
  durationSeconds: number,
  silences: Silence[],
  opts: SilenceOptions = {},
): KeepSeg[] {
  const padding = Math.max(0, opts.padding ?? 0.15);
  const raw: KeepSeg[] = [];
  let cursor = 0;
  const sorted = [...silences].sort((a, b) => a.start - b.start);
  for (const s of sorted) {
    const segEnd = Math.min(durationSeconds, s.end + padding);
    const segStart = Math.max(0, s.start - padding);
    if (segStart > cursor) raw.push({ start: cursor, end: Math.min(segStart, durationSeconds) });
    cursor = Math.max(cursor, segEnd);
  }
  if (cursor < durationSeconds) raw.push({ start: cursor, end: durationSeconds });
  // Merge overlaps / drop slivers < 0.2s (avoids flicker cuts).
  const merged: KeepSeg[] = [];
  for (const seg of raw) {
    const last = merged[merged.length - 1];
    if (last && seg.start <= last.end + 0.05) {
      last.end = Math.max(last.end, seg.end);
    } else if (seg.end - seg.start >= 0.2) {
      merged.push({ ...seg });
    }
  }
  return merged.length > 0 ? merged : [{ start: 0, end: durationSeconds }];
}

export function silenceRemovedSeconds(durationSeconds: number, keep: KeepSeg[]): number {
  return Math.max(0, durationSeconds - keep.reduce((sum, s) => sum + (s.end - s.start), 0));
}

// ─── Transcript re-timing ────────────────────────────────────────────────────
// Every structural op is expressed as keep-segments; inserts are shifts.

/** Clip transcript segments to keep-segments and rebase to the new timeline. */
export function filterMapSegments(
  segments: TranscriptSegment[],
  keep: KeepSeg[],
): TranscriptSegment[] {
  const out: TranscriptSegment[] = [];
  let offset = 0;
  for (const seg of keep) {
    const segStartMs = seg.start * 1000;
    const segEndMs = seg.end * 1000;
    for (const s of segments) {
      if (s.endMs <= segStartMs || s.startMs >= segEndMs) continue;
      const startMs = Math.max(s.startMs, segStartMs) - segStartMs + offset;
      const endMs = Math.min(s.endMs, segEndMs) - segStartMs + offset;
      if (endMs - startMs < 120) continue;
      out.push({ ...s, startMs: Math.round(startMs), endMs: Math.round(endMs) });
    }
    offset += segEndMs - segStartMs;
  }
  return out
    .sort((a, b) => a.startMs - b.startMs)
    .map((s, i) => ({ ...s, index: i }));
}

/** Shift every segment at/after `atSeconds` by `deltaSeconds` (b-roll inserts). */
export function shiftSegments(
  segments: TranscriptSegment[],
  atSeconds: number,
  deltaSeconds: number,
): TranscriptSegment[] {
  if (deltaSeconds === 0) return segments;
  const atMs = atSeconds * 1000;
  const deltaMs = Math.round(deltaSeconds * 1000);
  return segments.map((s) =>
    s.startMs >= atMs
      ? { ...s, startMs: s.startMs + deltaMs, endMs: s.endMs + deltaMs }
      : s,
  );
}

/** Whisper segments → burnable caption lines (splits over-long segments). */
export function transcriptToCaptionLines(
  segments: TranscriptSegment[],
  maxChars = 64,
): CaptionLine[] {
  const lines: CaptionLine[] = [];
  for (const s of segments) {
    const text = s.text.trim();
    if (!text) continue;
    if (text.length <= maxChars) {
      lines.push({ startSeconds: s.startMs / 1000, endSeconds: s.endMs / 1000, text });
      continue;
    }
    // Split long segments at word boundaries, timing proportional to chars.
    const words = text.split(/\s+/);
    const chunks: string[] = [];
    let current = "";
    for (const w of words) {
      if ((current + " " + w).trim().length > maxChars && current) {
        chunks.push(current.trim());
        current = w;
      } else {
        current = `${current} ${w}`;
      }
    }
    if (current.trim()) chunks.push(current.trim());
    const totalChars = chunks.join("").length || 1;
    const spanMs = s.endMs - s.startMs;
    let cursor = s.startMs;
    chunks.forEach((chunk, i) => {
      const chunkMs = Math.round((spanMs * chunk.length) / totalChars);
      const end = i === chunks.length - 1 ? s.endMs : cursor + chunkMs;
      lines.push({ startSeconds: cursor / 1000, endSeconds: end / 1000, text: chunk });
      cursor = end;
    });
  }
  return lines;
}

// ─── File assembly ops ───────────────────────────────────────────────────────

// Encoder args probed per local ffmpeg build (libx264 → h264_mf → mpeg4).
// Hardcoding "-preset veryfast" breaks minimal builds without libx264 with
// "Unrecognized option 'preset'", so every op below awaits this (cached).
async function encodeArgs(): Promise<string[]> {
  return probedEncoderArgs(20);
}

async function extractKeepSegments(
  dir: string,
  inputPath: string,
  keep: KeepSeg[],
  hasAudio: boolean,
): Promise<string[]> {
  const parts: string[] = [];
  for (let i = 0; i < keep.length; i += 1) {
    const seg = keep[i];
    const outPath = join(dir, `keep-${i}.mp4`);
    const args = [
      "-y",
      "-v",
      "error",
      "-ss",
      seg.start.toFixed(2),
      "-i",
      inputPath,
      "-t",
      Math.max(0.2, seg.end - seg.start).toFixed(2),
      "-map",
      "0:v:0",
      ...(await encodeArgs()),
    ];
    if (hasAudio) args.push("-map", "0:a:0?", "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-ar", "44100");
    args.push("-movflags", "+faststart", outPath);
    await runFfmpeg(args, dir);
    parts.push(outPath);
  }
  return parts;
}

async function concatCopy(dir: string, parts: string[], outName: string): Promise<string> {
  const listPath = join(dir, `${outName}.txt`);
  await writeFile(
    listPath,
    parts.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join("\n"),
    "utf-8",
  );
  const outPath = join(dir, outName);
  await runFfmpeg(
    ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", "-movflags", "+faststart", outPath],
    dir,
  );
  return outPath;
}

/** Keep [start,end] (re-encode, frame-accurate). */
export async function keepRangeFile(
  dir: string,
  inputPath: string,
  start: number,
  end: number,
  hasAudio: boolean,
): Promise<string> {
  const parts = await extractKeepSegments(dir, inputPath, [{ start, end }], hasAudio);
  return concatCopy(dir, parts, "range.mp4");
}

/** Assemble keep-segments into one file (silence-cut / section removal). */
export async function assembleKeepSegments(
  dir: string,
  inputPath: string,
  keep: KeepSeg[],
  hasAudio: boolean,
  outName: string,
): Promise<string> {
  const parts = await extractKeepSegments(dir, inputPath, keep, hasAudio);
  return concatCopy(dir, parts, outName);
}

// ─── B-roll ──────────────────────────────────────────────────────────────────

export interface BrollCandidate {
  pexelsId: number;
  previewImage: string | null;
  pageUrl: string;
  videographer: string | null;
  downloadUrl: string;
  width: number;
  height: number;
}

export async function searchBroll(
  query: string,
  orientation: "landscape" | "portrait",
): Promise<BrollCandidate[]> {
  if (!pexelsConfigured()) throw new Error("PEXELS_NOT_CONFIGURED");
  const videos = await searchPexels(query, { orientation });
  const out: BrollCandidate[] = [];
  for (const v of videos) {
    const file = pickFile(v, { orientation });
    if (!file?.link) continue;
    const raw = v as unknown as Record<string, unknown>;
    out.push({
      pexelsId: v.id,
      previewImage: typeof raw.image === "string" ? raw.image : null,
      pageUrl: v.url,
      videographer: v.user?.name ?? null,
      downloadUrl: file.link,
      width: file.width,
      height: file.height,
    });
  }
  return out;
}

export type BrollMode = "insert" | "overlay";

export interface BrollOp {
  query: string;
  /** Chosen Pexels file URL (from searchBroll). */
  downloadUrl: string;
  /** Seconds in the *current* timeline where the scene starts. */
  atSeconds: number;
  /** Scene length in seconds (clamped 1–15). */
  durationSeconds: number;
  mode: BrollMode;
  /** Overlay only: corner position. */
  position?: "bottom-right" | "bottom-left" | "top-right" | "top-left";
  /** Overlay only: width fraction of the base frame. */
  size?: number;
}

/**
 * Normalize a stock clip to the base frame (W/H/fps + AAC stereo when the
 * base has audio) and trim/pad to exactly durationSeconds.
 */
async function normalizeBrollToBase(
  dir: string,
  name: string,
  brollPath: string,
  base: { width: number; height: number; fps: number; hasAudio: boolean },
  durationSeconds: number,
): Promise<string> {
  const outPath = join(dir, name);
  const fps = Math.min(60, Math.max(24, Math.round(base.fps || 30)));
  const args = [
    "-y",
    "-v",
    "error",
    "-i",
    brollPath,
    "-vf",
    `scale=${base.width}:${base.height}:force_original_aspect_ratio=increase,crop=${base.width}:${base.height},setsar=1,fps=${fps}`,
    "-t",
    durationSeconds.toFixed(2),
    "-map",
    "0:v:0",
    ...(await encodeArgs()),
  ];
  if (base.hasAudio) {
    args.push(
      "-map",
      "0:a:0?",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-ac",
      "2",
      "-ar",
      "44100",
      "-af",
      `apad,atrim=0:${durationSeconds.toFixed(2)}`,
      "-shortest",
    );
  }
  args.push("-movflags", "+faststart", outPath);
  await runFfmpeg(args, dir);
  return outPath;
}

/** Splice a normalized scene into the base at `atSeconds` (timeline grows). */
async function insertBrollFile(
  dir: string,
  basePath: string,
  atSeconds: number,
  scenePath: string,
  baseDuration: number,
): Promise<{ outPath: string; addedSeconds: number }> {
  const sceneProbed = await probeVideoFile(scenePath);
  const added = sceneProbed.durationSeconds;
  const at = Math.min(Math.max(0, atSeconds), baseDuration);
  const parts: string[] = [];
  const listFor = async (name: string, from: number, to: number | null) => {
    const p = join(dir, name);
    const args = ["-y", "-v", "error", "-ss", from.toFixed(2), "-i", basePath];
    if (to !== null) args.push("-t", Math.max(0.2, to - from).toFixed(2));
    args.push("-c", "copy", "-movflags", "+faststart", p);
    await runFfmpeg(args, dir);
    return p;
  };
  if (at > 0.15) parts.push(await listFor("pre.mp4", 0, at));
  parts.push(scenePath);
  if (baseDuration - at > 0.15) parts.push(await listFor("post.mp4", at, null));
  // Re-encode concat: bulletproof across differing stream params.
  const outPath = join(dir, "inserted.mp4");
  const listPath = join(dir, "insert.txt");
  await writeFile(listPath, parts.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join("\n"), "utf-8");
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
      listPath,
      "-map",
      "0:v:0",
      ...(await encodeArgs()),
      "-map",
      "0:a:0?",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      outPath,
    ],
    dir,
  );
  return { outPath, addedSeconds: added };
}

function overlayXY(
  position: NonNullable<BrollOp["position"]>,
  base: { width: number; height: number },
  w: number,
  h: number,
  margin: number,
): string {
  switch (position) {
    case "bottom-left":
      return `${margin}:${base.height - h - margin}`;
    case "top-right":
      return `${base.width - w - margin}:${margin}`;
    case "top-left":
      return `${margin}:${margin}`;
    case "bottom-right":
    default:
      return `${base.width - w - margin}:${base.height - h - margin}`;
  }
}

/**
 * Volume envelope that hushes real pauses: 1 outside, linear ramps over
 * `fade` seconds, `hushLevel` inside. One `volume` filter with `eval=frame`
 * (mid-stream afade out+in chains mute everything on this ffmpeg build —
 * verified empirically). Pure + unit-testable; windows closer than 2×fade
 * merge so ramps never overlap.
 */
export function hushVolumeExpression(
  pauses: Silence[],
  fade = 0.15,
  hushLevel = 0.08,
): string {
  const sorted = [...pauses].sort((a, b) => a.start - b.start);
  const merged: Silence[] = [];
  for (const p of sorted) {
    const last = merged[merged.length - 1];
    if (last && p.start - last.end < fade * 2) {
      last.end = Math.max(last.end, p.end);
    } else {
      merged.push({ start: p.start, end: p.end });
    }
  }
  if (merged.length === 0) return "1";
  const f = fade.toFixed(2);
  const drop = (1 - hushLevel).toFixed(3);
  // NOTE: commas inside filter expressions must be escaped (,) or the
  // filtergraph parser splits the chain there — hence C() below.
  const C = "\\,";
  const terms = merged.map((p) => {
    const a = Math.max(0, p.start - fade).toFixed(2);
    const b = p.start.toFixed(2);
    const c = p.end.toFixed(2);
    const d = (p.end + fade).toFixed(2);
    const down = `(1-((t-${a})/${f})*${drop})`;
    const up = `(${hushLevel}+((t-${c})/${f})*${drop})`;
    return `(between(t${C}${a}${C}${b})*${down}+between(t${C}${b}${C}${c})*${hushLevel}+between(t${C}${c}${C}${d})*${up}+not(between(t${C}${a}${C}${d})))`;
  });
  return terms.join("*");
}

/**
 * Voice noise cleanup: highpass rumble + lowpass hiss edge + adaptive FFT
 * denoiser, then transcript pause-hush — real pauses (≥0.5s, from timings,
 * not dB) fade down to 8% so loud room noise goes quiet exactly where nobody
 * talks. Audio-only pass, video copies through. Light (nr=8) for mild room
 * tone, medium (nr=15) for loud fans/street hum like phone footage.
 */
async function denoiseAudio(
  dir: string,
  basePath: string,
  strength: "light" | "medium",
  segments: TranscriptSegment[] | null,
  totalDuration: number,
): Promise<string> {
  const outPath = join(dir, "denoised.mp4");
  const nr = strength === "medium" ? 15 : 8;
  const pauses = segments ? speechPauses(segments, 0.5, totalDuration).slice(0, 100) : [];
  const hush = pauses.length > 0 ? `,volume=${hushVolumeExpression(pauses)}:eval=frame` : "";
  const args = [
    "-y",
    "-v",
    "error",
    "-i",
    basePath,
    "-af",
    `highpass=f=60,lowpass=f=15000,afftdn=nr=${nr}:nf=-45${hush}`,
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-movflags",
    "+faststart",
    outPath,
  ];
  await runFfmpeg(args, dir);
  return outPath;
}

/**
 * Background music bed: loop the track under the whole video at a low fixed
 * volume with short fades, so speech stays in front. Video stream copies
 * through untouched. When the video has no audio track, the music becomes it.
 */
async function mixBackgroundMusic(
  dir: string,
  basePath: string,
  musicPath: string,
  opts: { volume: number; hasAudio: boolean; durationSeconds: number },
): Promise<string> {
  const outPath = join(dir, "music-mix.mp4");
  const volume = Math.min(0.5, Math.max(0.05, opts.volume));
  const duration = Math.max(1, opts.durationSeconds);
  const fade = Math.min(2, duration / 4);
  const args = [
    "-y",
    "-v",
    "error",
    "-i",
    basePath,
    "-stream_loop",
    "-1",
    "-i",
    musicPath,
    "-filter_complex",
    `[1:a]volume=${volume},afade=t=in:st=0:d=${fade},afade=t=out:st=${Math.max(0, duration - fade).toFixed(2)}:d=${fade}[bed];` +
      (opts.hasAudio
        // normalize=0 keeps speech at full level (amix would halve it);
        // alimiter catches the rare summed peak instead of clipping.
        ? `[0:a][bed]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[a]`
        : `[bed]anull[a]`),
    "-map",
    "0:v:0",
    "-c:v",
    "copy",
    "-map",
    "[a]",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-movflags",
    "+faststart",
    "-shortest",
    outPath,
  ];
  await runFfmpeg(args, dir);
  return outPath;
}

/**
 * YouTube 16:9 finish: blur-pad any shape to 1920x1080. The sharp picture
 * stays centered; a blurred copy of itself fills the sides — the standard
 * vertical-to-YouTube look, no stretching, no black bars.
 */
async function padToYoutubeLandscape(dir: string, basePath: string, hasAudio: boolean): Promise<string> {
  const outPath = join(dir, "youtube-16x9.mp4");
  const args = [
    "-y",
    "-v",
    "error",
    "-i",
    basePath,
    "-filter_complex",
    "[0:v]split[a][b];[a]scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,gblur=sigma=40[bg];[b]scale=-2:1080[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p[v]",
    "-map",
    "[v]",
    ...(await encodeArgs()),
  ];
  if (hasAudio) args.push("-map", "0:a:0?", "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-ar", "44100");
  args.push("-movflags", "+faststart", "-shortest", outPath);
  await runFfmpeg(args, dir);
  return outPath;
}

/**
 * Picture-in-picture overlay: the scene plays in a corner box from `at` for
 * `duration` while the main video + audio continue underneath.
 */
async function overlayBrollFile(
  dir: string,
  name: string,
  basePath: string,
  brollPath: string,
  at: number,
  durationSeconds: number,
  base: { width: number; height: number; hasAudio: boolean },
  position: NonNullable<BrollOp["position"]>,
  size: number,
): Promise<string> {
  const boxW = Math.max(160, Math.round(base.width * Math.min(0.45, Math.max(0.15, size))));
  const margin = Math.round(base.width * 0.03);
  const boxH = Math.round((boxW * 9) / 16);
  const xy = overlayXY(position, base, boxW, boxH, margin);
  const outPath = join(dir, name);
  const args = [
    "-y",
    "-v",
    "error",
    "-i",
    basePath,
    "-i",
    brollPath,
    "-filter_complex",
    `[1:v]scale=${boxW}:${boxH}:force_original_aspect_ratio=increase,crop=${boxW}:${boxH},setsar=1,fps=30,format=yuv420p[box];[0:v][box]overlay=${xy}:enable='between(t,${at.toFixed(2)},${(at + durationSeconds).toFixed(2)})'[v]`,
    "-map",
    "[v]",
    ...(await encodeArgs()),
  ];
  if (base.hasAudio) args.push("-map", "0:a:0?", "-c:a", "aac", "-b:a", "128k");
  args.push("-movflags", "+faststart", "-shortest", outPath);
  await runFfmpeg(args, dir);
  return outPath;
}

// ─── Full edit orchestrator ──────────────────────────────────────────────────

export interface FullEditInput {
  inputPath: string;
  transcript: TranscriptSegment[] | null;
  /** Keep-only range in seconds (current timeline = original). */
  keepRange?: { start: number; end: number } | null;
  /** Remove this section in seconds (applied before keepRange is illegal — pick one). */
  removeRange?: { start: number; end: number } | null;
  silence?: SilenceOptions & { enabled: boolean };
  brolls: BrollOp[];
  captions?: { enabled: boolean; text?: string; style?: SubtitleStyle };
  /** YouTube 16:9: blur-pad the finished cut to 1920x1080 (default keeps source shape). */
  youtube?: { enabled: boolean };
  /** Background music bed mixed under everything (applied last). */
  music?: { enabled: boolean; musicPath?: string; musicUrl?: string; volume?: number };
  /** Background-noise cleanup on the voice (before music is mixed). */
  denoise?: { enabled: boolean; strength?: "light" | "medium" };
  workdir?: string;
}

export interface FullEditResult {
  outPath: string;
  workdir: string;
  inputDuration: number;
  outputDuration: number;
  outputFormat: "vertical" | "youtube";
  outputWidth: number;
  outputHeight: number;
  /** True when a music bed was mixed under the final audio. */
  musicApplied: boolean;
  /** Voice noise-cleanup strength, when applied. */
  denoiseApplied: "light" | "medium" | null;
  /** Where the cut gaps came from: speech pauses (transcript) or audio dB. */
  silenceSource: "speech" | "audio";
  silenceRemovedSeconds: number;
  silencesCut: number;
  transcript: TranscriptSegment[] | null;
  captionsBurned: number;
  brollsApplied: { query: string; mode: BrollMode; at: number; duration: number }[];
  captionSource: "transcript" | "text" | "none";
}

export async function runFullEdit(input: FullEditInput): Promise<FullEditResult> {
  const dir = input.workdir ?? (await mkdtemp(join(tmpdir(), "edit-studio-")));
  const probed = await probeVideoFile(input.inputPath);
  if (!probed.hasVideo || probed.durationSeconds <= 0) {
    throw new Error("Could not read the source video.");
  }
  const base = {
    width: probed.width || 1280,
    height: probed.height || 720,
    fps: probed.fps || 30,
    hasAudio: probed.hasAudio,
  };
  let currentPath = input.inputPath;
  let currentDuration = probed.durationSeconds;
  let segments = input.transcript ? [...input.transcript] : null;

  // 1. Range op (keep-only XOR remove).
  if (input.keepRange) {
    const { start, end } = input.keepRange;
    if (!(end - start >= 1) || start < 0 || end > currentDuration + 0.5) {
      throw new Error("Invalid keep range.");
    }
    currentPath = await keepRangeFile(dir, currentPath, start, Math.min(end, currentDuration), base.hasAudio);
    if (segments) segments = filterMapSegments(segments, [{ start, end: Math.min(end, currentDuration) }]);
    currentDuration = (await probeVideoFile(currentPath)).durationSeconds;
  } else if (input.removeRange) {
    const { start, end } = input.removeRange;
    if (!(end - start >= 0.5) || start < 0 || end > currentDuration + 0.5) {
      throw new Error("Invalid remove range.");
    }
    const keep: KeepSeg[] = [];
    if (start > 0.15) keep.push({ start: 0, end: start });
    if (currentDuration - end > 0.15) keep.push({ start: end, end: currentDuration });
    if (keep.length === 0) throw new Error("Remove range covers the whole video.");
    currentPath = await assembleKeepSegments(dir, currentPath, keep, base.hasAudio, "removed.mp4");
    if (segments) segments = filterMapSegments(segments, keep);
    currentDuration = (await probeVideoFile(currentPath)).durationSeconds;
  }

  // 2. Silence cut — speech pauses first, audio dB fallback.
  // Phone footage has a loud room tone (this project's 90s demo never drops
  // below -10dB RMS), so silencedetect finds nothing even across 12s speech
  // pauses. Transcript timings say where nobody talks; they are strictly
  // better whenever a transcript exists.
  let silenceRemoved = 0;
  let silencesCut = 0;
  let silenceSource: "speech" | "audio" = "audio";
  if (input.silence?.enabled && base.hasAudio) {
    const minDuration = input.silence.minDuration ?? 0.8;
    const fromSpeech = !!segments && segments.length > 0;
    const { silences } = segments && segments.length > 0
      ? { silences: speechPauses(segments, minDuration, currentDuration) }
      : await detectSilences(currentPath, input.silence);
    if (fromSpeech) silenceSource = "speech";
    const keep = keepSegmentsFor(currentDuration, silences, input.silence);
    silencesCut = silences.length;
    silenceRemoved = silenceRemovedSeconds(currentDuration, keep);
    if (keep.length > 1 || silenceRemoved > 0.05) {
      currentPath = await assembleKeepSegments(dir, currentPath, keep, base.hasAudio, "desilenced.mp4");
      if (segments) segments = filterMapSegments(segments, keep);
      currentDuration = (await probeVideoFile(currentPath)).durationSeconds;
    } else {
      silenceRemoved = 0;
      silencesCut = 0;
    }
  }

  // 3. B-roll (descending `at` so earlier timestamps stay valid).
  const brollsApplied: FullEditResult["brollsApplied"] = [];
  const ordered = [...input.brolls]
    .filter((b) => b.downloadUrl && b.durationSeconds > 0)
    .sort((a, b) => b.atSeconds - a.atSeconds);
  let overlayIndex = 0;
  for (const b of ordered) {
    const dur = Math.min(15, Math.max(1, b.durationSeconds));
    const at = Math.min(Math.max(0, b.atSeconds), currentDuration);
    let brollBytes: Buffer;
    try {
      brollBytes = await downloadPexelsFile(b.downloadUrl, 256 * 1024 * 1024);
    } catch {
      continue; // Skip unreachable stock — never fail the whole edit.
    }
    const brollPath = join(dir, `broll-src-${overlayIndex}.mp4`);
    await writeFile(brollPath, brollBytes);
    try {
      if (b.mode === "overlay") {
        const out = await overlayBrollFile(
          dir,
          `overlay-${overlayIndex}.mp4`,
          currentPath,
          brollPath,
          at,
          dur,
          base,
          b.position ?? "bottom-right",
          b.size ?? 0.28,
        );
        currentPath = out;
      } else {
        const scene = await normalizeBrollToBase(dir, `scene-${overlayIndex}.mp4`, brollPath, base, dur);
        const { outPath, addedSeconds } = await insertBrollFile(dir, currentPath, at, scene, currentDuration);
        currentPath = outPath;
        currentDuration += addedSeconds;
        if (segments) segments = shiftSegments(segments, at, addedSeconds);
      }
      brollsApplied.push({ query: b.query, mode: b.mode, at, duration: dur });
    } catch {
      continue; // A bad stock file never kills the edit.
    }
    overlayIndex += 1;
  }
  // Re-probe after overlays (duration unchanged, but be honest).
  if (brollsApplied.length > 0) {
    currentDuration = (await probeVideoFile(currentPath)).durationSeconds;
  }

  // 4. Captions (burned LAST so timed lines match the final timeline).
  let captionsBurned = 0;
  let captionSource: FullEditResult["captionSource"] = "none";
  if (input.captions?.enabled) {
    const buffer = await readFile(currentPath);
    if (segments && segments.length > 0) {
      const lines = transcriptToCaptionLines(segments);
      if (lines.length > 0) {
        const burned = await burnAssCaptions(buffer, lines, input.captions.style);
        await writeFile(currentPath, burned.buffer);
        captionsBurned = lines.length;
        captionSource = "transcript";
      }
    } else if (input.captions.text?.trim()) {
      const burned = await burnBottomCaptions(buffer, input.captions.text, input.captions.style);
      await writeFile(currentPath, burned.buffer);
      captionsBurned = burned.captions.length;
      captionSource = "text";
    }
    currentDuration = (await probeVideoFile(currentPath)).durationSeconds;
  }

  // 5. YouTube 16:9 LAST (after captions, so subs ride on the picture).
  let outputFormat: FullEditResult["outputFormat"] = "vertical";
  let outputWidth = base.width;
  let outputHeight = base.height;
  if (input.youtube?.enabled) {
    currentPath = await padToYoutubeLandscape(dir, currentPath, base.hasAudio);
    currentDuration = (await probeVideoFile(currentPath)).durationSeconds;
    outputFormat = "youtube";
    outputWidth = 1920;
    outputHeight = 1080;
  }

  // 6. Noise cleanup on the voice (before music: clean speech, then bed).
  let denoiseApplied: "light" | "medium" | null = null;
  if (input.denoise?.enabled && base.hasAudio) {
    currentPath = await denoiseAudio(
      dir,
      currentPath,
      input.denoise.strength ?? "medium",
      segments,
      currentDuration,
    );
    currentDuration = (await probeVideoFile(currentPath)).durationSeconds;
    denoiseApplied = input.denoise.strength ?? "medium";
  }

  // 7. Background music LAST (audio-only; video stream copies through).
  let musicApplied = false;
  const musicWanted = input.music?.enabled && (input.music.musicPath || input.music.musicUrl);
  if (musicWanted) {
    // Library tracks arrive as URLs: fetch into the workdir (capped). A dead
    // link skips the bed, never the edit.
    let musicPath = input.music?.musicPath;
    if (!musicPath && input.music?.musicUrl) {
      try {
        const bytes = await downloadPexelsFile(input.music.musicUrl, 64 * 1024 * 1024);
        musicPath = join(dir, "library-bed.mp3");
        await writeFile(musicPath, bytes);
      } catch {
        musicPath = undefined;
      }
    }
    if (musicPath) {
      try {
        currentPath = await mixBackgroundMusic(dir, currentPath, musicPath, {
          volume: input.music?.volume ?? 0.15,
          hasAudio: base.hasAudio,
          durationSeconds: currentDuration,
        });
        currentDuration = (await probeVideoFile(currentPath)).durationSeconds;
        musicApplied = true;
      } catch {
        // A corrupt bed never kills the edit.
      }
    }
  }

  return {
    outPath: currentPath,
    workdir: dir,
    inputDuration: probed.durationSeconds,
    outputDuration: currentDuration,
    outputFormat,
    outputWidth,
    outputHeight,
    musicApplied,
    denoiseApplied,
    silenceSource,
    silenceRemovedSeconds: silenceRemoved,
    silencesCut,
    transcript: segments,
    captionsBurned,
    brollsApplied,
    captionSource,
  };
}
