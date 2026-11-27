// ─── ReelEditor composition — 9:16 reel trim / insert / captions ────────────
// Replaces video-postprocess.ts trimClipRange + insertClipAt for reels:
//   segments = keep-list into the source (trim/cut = 1-2 entries),
//   inserts  = clips spliced at final-timeline positions,
//   captions = word cues on the FINAL timeline (burn-last equivalent).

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

export const REEL_FPS = 30;
export const REEL_WIDTH = 1080;
export const REEL_HEIGHT = 1920;

export interface ReelEditorProps {
  /** Remote http(s) URL of the source reel (never a disk path). */
  src: string;
  srcDurationFrames: number;
  segments: KeepSegment[];
  inserts: InsertClip[];
  captions: CaptionCue[];
  captionStyle: CaptionStyle;
  volume: number;
}

export const defaultReelProps: ReelEditorProps = {
  src: "https://remotion.dev/blank.mp4",
  srcDurationFrames: 300,
  segments: [{ fromFrame: 0, durationFrames: 300 }],
  inserts: [],
  captions: [],
  captionStyle: DEFAULT_CAPTION_STYLE,
  volume: 1,
};

export const ReelEditor: React.FC<ReelEditorProps> = ({
  src,
  segments,
  inserts,
  captions,
  captionStyle,
  volume,
}) => {
  const placed = placeSegments(segments, inserts);
  const safeInserts = [...inserts].sort((a, b) => a.atFrame - b.atFrame);
  const safeCaptions = captions.filter((c) => c.endFrame > c.startFrame);

  return (
    <AbsoluteFill style={{ backgroundColor: "black" }}>
      {placed.map((seg, i) => (
        <Sequence
          // Legacy tooling note: framework-specific rule is not part of this ESLint configuration.
          key={`seg-${i}`}
          from={seg.timelineFrom}
          durationInFrames={Math.max(1, Math.round(seg.durationFrames))}
          name={`keep-${i}`}
        >
          <OffthreadVideo
            src={resolveMediaSrc(src)}
            trimBefore={Math.max(0, Math.round(seg.fromFrame))}
            volume={volume}
            muted={volume <= 0}
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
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
          {ins.kind === "still" ? (
            // Stills arrive as rendered video clips (imageToVideoClip parity)
            // so the timeline never branches on media type.
            <OffthreadVideo
              src={resolveMediaSrc(ins.src)}
              volume={0}
              muted
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
              pauseWhenBuffering
            />
          ) : (
            <OffthreadVideo
              src={resolveMediaSrc(ins.src)}
              volume={volume}
              muted={volume <= 0}
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
              pauseWhenBuffering
            />
          )}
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
          <CaptionLine cue={cue} style={captionStyle} baseFontPx={76} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};
