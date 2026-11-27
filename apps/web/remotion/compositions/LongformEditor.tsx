// ─── LongformEditor composition — 16:9 keep-list / inserts / captions ───────
// Replaces edit-engine.ts keepRangeFile + assembleKeepSegments + insertBrollFile
// (insert mode) + burnAssCaptions for the supported op subset. Silence-cut,
// overlay-PiP b-roll, denoise, music and blur-pad stay on ffmpeg (the router
// forces legacy whenever those ops are present).

import React from "react";
import { AbsoluteFill, OffthreadVideo, Sequence } from "remotion";
import { CaptionLine } from "./CaptionLine";
import { resolveMediaSrc } from "./media-src";
import {
  DEFAULT_CAPTION_STYLE,
  placeSegments,
  type CaptionCue,
  type CaptionStyle,
  type InsertClip,
  type KeepSegment,
} from "./caption-layout";

export const LONGFORM_FPS = 30;
export const LONGFORM_WIDTH = 1920;
export const LONGFORM_HEIGHT = 1080;

export interface LongformEditorProps {
  /** Remote http(s) URL of the source video (never a disk path). */
  src: string;
  srcDurationFrames: number;
  /** Silence-cut / remove-range output (ordered keep-list). */
  keep: KeepSegment[];
  inserts: InsertClip[];
  captions: CaptionCue[];
  captionStyle: CaptionStyle;
  volume: number;
}

export const defaultLongformProps: LongformEditorProps = {
  src: "https://remotion.dev/blank.mp4",
  srcDurationFrames: 900,
  keep: [{ fromFrame: 0, durationFrames: 900 }],
  inserts: [],
  captions: [],
  captionStyle: DEFAULT_CAPTION_STYLE,
  volume: 1,
};

export const LongformEditor: React.FC<LongformEditorProps> = ({
  src,
  keep,
  inserts,
  captions,
  captionStyle,
  volume,
}) => {
  const placed = placeSegments(keep, inserts);
  const safeInserts = [...inserts].sort((a, b) => a.atFrame - b.atFrame);
  const safeCaptions = captions.filter((c) => c.endFrame > c.startFrame);

  return (
    <AbsoluteFill style={{ backgroundColor: "black" }}>
      {placed.map((seg, i) => (
        <Sequence
          // Legacy tooling note: framework-specific rule is not part of this ESLint configuration.
          key={`keep-${i}`}
          from={seg.timelineFrom}
          durationInFrames={Math.max(1, Math.round(seg.durationFrames))}
          name={`keep-${i}`}
        >
          <OffthreadVideo
            src={resolveMediaSrc(src)}
            trimBefore={Math.max(0, Math.round(seg.fromFrame))}
            volume={volume}
            muted={volume <= 0}
            style={{ width: "100%", height: "100%", objectFit: "contain" }}
            pauseWhenBuffering
          />
        </Sequence>
      ))}
      {safeInserts.map((ins, i) => (
        <Sequence
          // Legacy tooling note: framework-specific rule is not part of this ESLint configuration.
          key={`ins-${i}`}
          from={Math.max(0, Math.round(ins.atFrame))}
          durationInFrames={Math.max(1, Math.round(ins.durationFrames))}
          name={`insert-${i}`}
        >
          <OffthreadVideo
            src={resolveMediaSrc(ins.src)}
            volume={ins.kind === "still" ? 0 : volume}
            muted={ins.kind === "still" || volume <= 0}
            style={{ width: "100%", height: "100%", objectFit: "contain" }}
            pauseWhenBuffering
          />
        </Sequence>
      ))}
      {safeCaptions.map((cue, i) => (
        <Sequence
          // Legacy tooling note: framework-specific rule is not part of this ESLint configuration.
          key={`cap-${i}`}
          from={Math.max(0, Math.round(cue.startFrame))}
          durationInFrames={Math.max(1, Math.round(cue.endFrame - cue.startFrame))}
          name={`caption-${i}`}
        >
          <CaptionLine cue={cue} style={captionStyle} baseFontPx={56} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};
