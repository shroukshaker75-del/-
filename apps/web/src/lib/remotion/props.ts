// ─── Remotion prop schemas (single source of truth) ─────────────────────────
// Mirrors remotion/compositions/caption-layout.ts in the Next.js bundle.
// (Duplicated rather than imported: remotion/ must stay OUT of the Next.js
// bundle, so src/ can only share `import type`s — runtime code is copied.)
// Preview (Player) and render (renderMedia) build the SAME object, so what
// the user sees is what the server renders.

import { z } from "zod";

export const REEL_FPS = 30;
export const LONGFORM_FPS = 30;
export const REEL_WIDTH = 1080;
export const REEL_HEIGHT = 1920;
export const LONGFORM_WIDTH = 1920;
export const LONGFORM_HEIGHT = 1080;

export const DEFAULT_CAPTION_STYLE = {
  fontFamily: "Inter",
  fill: "#ffffff",
  highlight: "#ffd54a",
  stroke: 3,
  animation: "word-pop",
  position: "lower-third",
} as const;

/** Render-path staged-file marker. See remotion/compositions/caption-layout. */
export const SERVE_PREFIX = "serve:";

export function serveRef(jobId: string, fileName: string): string {
  const safeJob = jobId.replace(/[^a-zA-Z0-9_-]/g, "");
  const safeFile = fileName.replace(/[^a-zA-Z0-9_.-]/g, "");
  return `${SERVE_PREFIX}${safeJob}/${safeFile}`;
}

const KeepSegmentSchema = z.object({
  fromFrame: z.number().int().min(0),
  durationFrames: z.number().int().min(1),
});

const InsertClipSchema = z.object({
  src: z.string().min(1).max(2048),
  atFrame: z.number().int().min(0),
  durationFrames: z.number().int().min(15).max(900),
  kind: z.enum(["video", "still"]),
});

const CaptionCueSchema = z
  .object({
    startFrame: z.number().int().min(0),
    endFrame: z.number().int().min(0),
    text: z.string().min(1).max(140),
  })
  .refine((c) => c.endFrame > c.startFrame, { message: "endFrame must exceed startFrame" });

const CaptionStyleSchema = z.object({
  fontFamily: z.string().max(60).default("Inter"),
  fill: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default("#ffffff"),
  highlight: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default("#ffd54a"),
  stroke: z.number().min(0).max(8).default(3),
  animation: z.enum(["karaoke", "word-pop", "fade"]).default("word-pop"),
  position: z.enum(["lower-third", "center", "top"]).default("lower-third"),
});

export const ReelEditorPropsSchema = z.object({
  src: z.string().min(1).max(2048),
  srcDurationFrames: z.number().int().positive(),
  segments: z.array(KeepSegmentSchema).min(1).max(20),
  inserts: z.array(InsertClipSchema).max(5).default([]),
  captions: z.array(CaptionCueSchema).max(200).default([]),
  captionStyle: CaptionStyleSchema.default({}),
  volume: z.number().min(0).max(1).default(1),
});

export type ReelEditorProps = z.infer<typeof ReelEditorPropsSchema>;

export const LongformEditorPropsSchema = z.object({
  src: z.string().min(1).max(2048),
  srcDurationFrames: z.number().int().positive(),
  keep: z.array(KeepSegmentSchema).min(1).max(200),
  inserts: z.array(InsertClipSchema).max(10).default([]),
  captions: z.array(CaptionCueSchema).max(2000).default([]),
  captionStyle: CaptionStyleSchema.default({}),
  volume: z.number().min(0).max(1).default(1),
});

export type LongformEditorProps = z.infer<typeof LongformEditorPropsSchema>;

/** Seconds → frames at the composition fps. */
export function secondsToFrames(seconds: number, fps: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.max(0, Math.round(seconds * fps));
}

/** Final Player/render timeline length for reel props. */
export function reelTotalFrames(p: ReelEditorProps): number {
  const kept = p.segments.reduce((s, x) => s + Math.max(0, Math.round(x.durationFrames)), 0);
  const added = p.inserts.reduce((s, x) => s + Math.max(0, Math.round(x.durationFrames)), 0);
  return Math.max(15, kept + added);
}

/** Final Player/render timeline length for long-form props. */
export function longformTotalFrames(p: LongformEditorProps): number {
  const kept = p.keep.reduce((s, x) => s + Math.max(0, Math.round(x.durationFrames)), 0);
  const added = p.inserts.reduce((s, x) => s + Math.max(0, Math.round(x.durationFrames)), 0);
  return Math.max(30, kept + added);
}

/**
 * Reel trim (seconds, source timeline) → single-segment props. Mirrors
 * trimClipRange validation: range must sit inside the source and keep ≥0.5s.
 */
export function reelTrimToProps(args: {
  src: string;
  srcDurationSeconds: number;
  trimStartSeconds: number;
  trimEndSeconds: number | null;
}): ReelEditorProps {
  const fps = REEL_FPS;
  const srcDurationFrames = Math.max(1, secondsToFrames(args.srcDurationSeconds, fps));
  const fromFrame = Math.max(0, secondsToFrames(args.trimStartSeconds, fps));
  const endFrame =
    args.trimEndSeconds === null
      ? srcDurationFrames
      : Math.min(srcDurationFrames, secondsToFrames(args.trimEndSeconds, fps));
  const durationFrames = Math.max(15, endFrame - fromFrame);
  return {
    src: args.src,
    srcDurationFrames,
    segments: [{ fromFrame, durationFrames }],
    inserts: [],
    captions: [],
    captionStyle: { ...DEFAULT_CAPTION_STYLE },
    volume: 1,
  };
}

/** Map the restyle-route subtitle style onto a Remotion caption style. */
export function restyleToCaptionStyle(style: {
  font?: unknown;
  fill?: unknown;
  highlight?: unknown;
  stroke?: unknown;
  animation?: unknown;
  position?: unknown;
}): Record<string, unknown> {
  const hex = (v: unknown, fallback: string): string =>
    typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v : fallback;
  const anim = style.animation === "karaoke" || style.animation === "fade" ? style.animation : "word-pop";
  const pos =
    style.position === "center" || style.position === "top" ? style.position : "lower-third";
  return {
    fontFamily: typeof style.font === "string" && style.font.length > 0 ? style.font.slice(0, 60) : "Inter",
    fill: hex(style.fill, "#ffffff"),
    highlight: hex(style.highlight, "#ffd54a"),
    stroke: typeof style.stroke === "number" ? Math.min(8, Math.max(0, style.stroke)) : 3,
    animation: anim,
    position: pos,
  };
}

/**
 * Whisper-style transcript segments (seconds) → caption cues (frames) through
 * a keep-list, so captions match the FINAL timeline. `keepMs` entries are
 * {startMs, endMs} on the SOURCE timeline; cues outside every keep are
 * dropped, cues inside are re-based to final-timeline frames.
 */
export function transcriptToCues(
  transcript: { startMs: number; endMs: number; text: string }[],
  keepMs: { startMs: number; endMs: number }[],
  fps: number,
): { startFrame: number; endFrame: number; text: string }[] {
  const cues: { startFrame: number; endFrame: number; text: string }[] = [];
  let base = 0;
  for (const k of keepMs) {
    for (const seg of transcript) {
      const s = Math.max(seg.startMs, k.startMs);
      const e = Math.min(seg.endMs, k.endMs);
      if (e - s < 200) continue;
      const text = seg.text.trim().slice(0, 140);
      if (!text) continue;
      const startFrame = base + Math.round(((s - k.startMs) / 1000) * fps);
      const endFrame = base + Math.round(((e - k.startMs) / 1000) * fps);
      if (endFrame > startFrame) cues.push({ startFrame, endFrame, text });
    }
    base += Math.round(((k.endMs - k.startMs) / 1000) * fps);
  }
  return cues;
}
