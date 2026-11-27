// ─── Shared timeline math (pure, serializable, unit-testable) ───────────────
// Mirrors edit-engine.ts keep-list semantics in frames instead of seconds:
// segments/keep = ordered keep-list into the SOURCE; inserts land at positions
// in the FINAL timeline and shift everything after them.

export interface KeepSegment {
  /** Source frame the kept range starts at (trimBefore equivalent). */
  fromFrame: number;
  /** Kept length in frames (≥1). */
  durationFrames: number;
}

export interface InsertClip {
  /** Remote http(s) URL of the clip (never a local disk path). */
  src: string;
  /** Position in the FINAL timeline where the insert starts. */
  atFrame: number;
  durationFrames: number;
  kind: "video" | "still";
}

export interface CaptionCue {
  /** Timeline frames on the FINAL (post-edit) timeline. */
  startFrame: number;
  endFrame: number;
  text: string;
}

export type CaptionAnimation = "karaoke" | "word-pop" | "fade";
export type CaptionPosition = "lower-third" | "center" | "top";

export interface CaptionStyle {
  fontFamily: string;
  fill: string;
  highlight: string;
  stroke: number;
  animation: CaptionAnimation;
  position: CaptionPosition;
}

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  fontFamily: "Inter",
  fill: "#ffffff",
  highlight: "#ffd54a",
  stroke: 3,
  animation: "word-pop",
  position: "lower-third",
};

/** Final timeline length = kept frames + inserted frames. */
export function totalDurationFrames(
  segments: KeepSegment[],
  inserts: InsertClip[],
  _fps: number,
): number {
  const kept = segments.reduce((sum, s) => sum + Math.max(0, Math.round(s.durationFrames)), 0);
  const added = inserts.reduce((sum, i) => sum + Math.max(0, Math.round(i.durationFrames)), 0);
  return kept + added;
}

export interface PlacedSegment extends KeepSegment {
  /** Start on the FINAL timeline (after insert shifts). */
  timelineFrom: number;
}

/**
 * Lay keep-segments end-to-end, shifting each one right by every insert that
 * lands at or before its natural position. Same guarantee as
 * edit-engine.ts shiftSegments: captions addressed on the final timeline
 * always line up with the stitched picture.
 */
export function placeSegments(
  segments: KeepSegment[],
  inserts: InsertClip[],
): PlacedSegment[] {
  const orderedInserts = [...inserts].sort((a, b) => a.atFrame - b.atFrame);
  const placed: PlacedSegment[] = [];
  let cursor = 0;
  for (const seg of segments) {
    let shift = 0;
    for (const ins of orderedInserts) {
      if (ins.atFrame <= cursor) shift += Math.max(0, Math.round(ins.durationFrames));
    }
    placed.push({ ...seg, timelineFrom: cursor + shift });
    cursor += Math.max(0, Math.round(seg.durationFrames));
  }
  return placed;
}

/** Seconds → frames at the composition fps (rounded, ≥0). */
export function secondsToFrames(seconds: number, fps: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.max(0, Math.round(seconds * fps));
}

/** Frames → seconds (for logging / meta persistence). */
export function framesToSeconds(frames: number, fps: number): number {
  if (!Number.isFinite(frames) || frames <= 0 || fps <= 0) return 0;
  return frames / fps;
}

// ─── Serve-staged media refs (render path only) ─────────────────────────────
// Headless Chromium cannot read disk paths (E:\…) and carries no session
// cookies, so authed preview URLs 403 there. The render route stages each
// local input into <bundle>/public/__serve__/<jobId>/ and passes
// `serve:<jobId>/<file>` refs; the composition resolves them via staticFile
// (bundle-relative HTTP). The @remotion/player preview keeps using the real
// http(s) preview URLs (browser cookies authenticate those) — refs never
// appear in Player props.
export const SERVE_PREFIX = "serve:";

export function serveRef(jobId: string, fileName: string): string {
  const safeJob = jobId.replace(/[^a-zA-Z0-9_-]/g, "");
  const safeFile = fileName.replace(/[^a-zA-Z0-9_.-]/g, "");
  return `${SERVE_PREFIX}${safeJob}/${safeFile}`;
}

export function isServeRef(src: string): boolean {
  return src.startsWith(SERVE_PREFIX);
}
