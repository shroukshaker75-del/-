// ─── Remotion edit renders (server-only, called from edit API routes) ───────
// Each function stages local buffers via serve: refs, renders the matching
// composition, and returns mp4 bytes + duration. They THROW on any failure
// (missing bundle/package included) — callers catch and run the legacy
// ffmpeg path with an honest warning, so Remotion can never hard-break an
// edit. Generation engines never call this file.

import { readFile } from "node:fs/promises";
import { probeVideoBuffer } from "../video-postprocess";
import {
  LONGFORM_FPS,
  REEL_FPS,
  DEFAULT_CAPTION_STYLE,
  restyleToCaptionStyle,
  secondsToFrames,
  transcriptToCues,
} from "../../contracts/remotion";
import { cleanupRender, renderComposition } from "./render";

export interface EditRenderOutput {
  buffer: Buffer;
  durationSeconds: number;
  durationInFrames: number;
}

async function outputBytes(outputPath: string): Promise<Buffer> {
  try {
    return await readFile(outputPath);
  } finally {
    await cleanupRender(outputPath);
  }
}

/** Reel trim: single keep-segment over the source (trimClipRange parity). */
export async function renderReelTrim(
  base: Buffer,
  trimStartSeconds: number,
  trimEndSeconds: number,
): Promise<EditRenderOutput> {
  const probed = await probeVideoBuffer(base);
  const srcDurationSeconds = probed.durationSeconds > 0 ? probed.durationSeconds : trimEndSeconds;
  const fps = REEL_FPS;
  const srcDurationFrames = Math.max(1, secondsToFrames(srcDurationSeconds, fps));
  const fromFrame = Math.max(0, secondsToFrames(trimStartSeconds, fps));
  const endFrame = Math.min(srcDurationFrames, secondsToFrames(trimEndSeconds, fps));
  const durationFrames = Math.max(15, endFrame - fromFrame);
  const out = await renderComposition({
    compositionId: "reel-editor",
    files: [{ name: "base.mp4", data: base }],
    mapProps: (refs) => ({
      src: refs["base.mp4"],
      srcDurationFrames,
      segments: [{ fromFrame, durationFrames }],
      inserts: [],
      captions: [],
      captionStyle: { ...DEFAULT_CAPTION_STYLE },
      volume: 1,
    }),
    timeoutMs: 5 * 60_000,
  });
  const buffer = await outputBytes(out.outputPath);
  return { buffer, durationSeconds: out.durationInFrames / fps, durationInFrames: out.durationInFrames };
}

/** Reel insert: full base keep + one insert at the cut point. */
export async function renderReelInsert(
  base: Buffer,
  atSeconds: number,
  middle: Buffer,
  middleKind: "video" | "still",
): Promise<EditRenderOutput> {
  const fps = REEL_FPS;
  const baseProbed = await probeVideoBuffer(base);
  const baseSeconds = baseProbed.durationSeconds > 0 ? baseProbed.durationSeconds : 0;
  const baseFrames = Math.max(1, secondsToFrames(baseSeconds, fps));
  const middleProbed = await probeVideoBuffer(middle).catch(() => ({ durationSeconds: 0 }));
  const middleSeconds =
    middleKind === "still"
      ? 3
      : Math.min(120, (middleProbed as { durationSeconds: number }).durationSeconds || 3);
  const middleFrames = Math.max(15, secondsToFrames(middleSeconds, fps));
  const atFrame = Math.max(0, Math.min(baseFrames, secondsToFrames(atSeconds, fps)));
  const out = await renderComposition({
    compositionId: "reel-editor",
    files: [
      { name: "base.mp4", data: base },
      { name: "middle.mp4", data: middle },
    ],
    mapProps: (refs) => ({
      src: refs["base.mp4"],
      srcDurationFrames: baseFrames,
      segments: [{ fromFrame: 0, durationFrames: baseFrames }],
      inserts: [{ src: refs["middle.mp4"], atFrame, durationFrames: middleFrames, kind: middleKind }],
      captions: [],
      captionStyle: { ...DEFAULT_CAPTION_STYLE },
      volume: 1,
    }),
    timeoutMs: 5 * 60_000,
  });
  const buffer = await outputBytes(out.outputPath);
  return { buffer, durationSeconds: out.durationInFrames / fps, durationInFrames: out.durationInFrames };
}

export interface RestyleInput {
  text: string;
  style: {
    font?: unknown;
    fill?: unknown;
    highlight?: unknown;
    stroke?: unknown;
    animation?: unknown;
    position?: unknown;
  };
}

/** Restyle: full-length keep + one full-length caption cue (burn parity). */
export async function renderRestyle(base: Buffer, input: RestyleInput): Promise<EditRenderOutput> {
  const fps = REEL_FPS;
  const probed = await probeVideoBuffer(base);
  const baseSeconds = probed.durationSeconds > 0 ? probed.durationSeconds : 0;
  const baseFrames = Math.max(15, secondsToFrames(baseSeconds || 5, fps));
  const text = input.text.trim().slice(0, 140);
  const out = await renderComposition({
    compositionId: "reel-editor",
    files: [{ name: "base.mp4", data: base }],
    mapProps: (refs) => ({
      src: refs["base.mp4"],
      srcDurationFrames: baseFrames,
      segments: [{ fromFrame: 0, durationFrames: baseFrames }],
      inserts: [],
      captions: text ? [{ startFrame: 0, endFrame: baseFrames, text }] : [],
      captionStyle: restyleToCaptionStyle(input.style),
      volume: 1,
    }),
    timeoutMs: 5 * 60_000,
  });
  const buffer = await outputBytes(out.outputPath);
  return { buffer, durationSeconds: out.durationInFrames / fps, durationInFrames: out.durationInFrames };
}

/**
 * Long-form keep/cut + transcript-timed captions (runFullEdit subset parity).
 * keepMs = ordered keep-list on the SOURCE timeline; transcript re-timed
 * through the same keeps so captions match the final timeline. When there is
 * no transcript but fallbackText is given, the text is chunked into
 * sequential full-timeline cues (static-text burn parity).
 */
export async function renderLongformKeep(args: {
  base: Buffer;
  keepMs: { startMs: number; endMs: number }[];
  transcript: { startMs: number; endMs: number; text: string }[];
  fallbackText?: string;
  captionStyle?: RestyleInput["style"];
  captionsEnabled?: boolean;
}): Promise<EditRenderOutput & { captionsBurned: boolean; captionSource: string }> {
  const fps = LONGFORM_FPS;
  const probed = await probeVideoBuffer(args.base);
  const baseSeconds = probed.durationSeconds > 0 ? probed.durationSeconds : 0;
  const srcDurationFrames = Math.max(30, secondsToFrames(baseSeconds || 60, fps));
  const keep = args.keepMs.map((k) => ({
    fromFrame: Math.max(0, Math.round((k.startMs / 1000) * fps)),
    durationFrames: Math.max(6, Math.round(((k.endMs - k.startMs) / 1000) * fps)),
  }));
  const captions =
    args.captionsEnabled === false
      ? []
      : transcriptToCues(args.transcript, args.keepMs, fps).map((c) => ({
          ...c,
          text: c.text.slice(0, 140),
        }));
  const totalKeepFrames = keep.reduce((sum, k) => sum + Math.max(0, k.durationFrames), 0);
  if (captions.length === 0 && args.captionsEnabled !== false && args.fallbackText?.trim()) {
    captions.push(...chunkTextToCues(args.fallbackText.trim(), totalKeepFrames));
  }
  const out = await renderComposition({
    compositionId: "longform-editor",
    files: [{ name: "base.mp4", data: args.base }],
    mapProps: (refs) => ({
      src: refs["base.mp4"],
      srcDurationFrames,
      keep,
      inserts: [],
      captions,
      captionStyle: args.captionStyle ? restyleToCaptionStyle(args.captionStyle) : {},
      volume: 1,
    }),
    timeoutMs: 15 * 60_000,
  });
  const longformBuffer = await outputBytes(out.outputPath);
  const onlyFallback = args.transcript.length === 0;
  const captionsBurned = args.captionsEnabled !== false && captions.length > 0;
  return {
    buffer: longformBuffer,
    durationSeconds: out.durationInFrames / fps,
    durationInFrames: out.durationInFrames,
    captionsBurned,
    captionSource: captionsBurned ? (onlyFallback ? "text" : "transcript") : "none",
  };
}

/** Split static text into ≤140-char sequential cues across totalFrames. */
function chunkTextToCues(
  text: string,
  totalFrames: number,
): { startFrame: number; endFrame: number; text: string }[] {
  const words = text.split(/\s+/).filter(Boolean);
  const chunks: string[] = [];
  let current = "";
  for (const w of words) {
    const next = current ? `${current} ${w}` : w;
    if (next.length > 140 && current) {
      chunks.push(current);
      current = w;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  const sliced = chunks.slice(0, 200);
  const per = Math.max(1, Math.floor(totalFrames / Math.max(1, sliced.length)));
  return sliced.map((chunk, i) => ({
    startFrame: i * per,
    endFrame: i === sliced.length - 1 ? totalFrames : (i + 1) * per,
    text: chunk,
  }));
}
