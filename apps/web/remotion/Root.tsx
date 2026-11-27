// ─── Remotion composition root ───────────────────────────────────────────────
// Two edit compositions: 9:16 reel editor + 16:9 long-form editor.
// Fonts load once here so every frame renders with the right typeface.

import React from "react";
import { Composition } from "remotion";
// Legacy tooling note: framework-specific rule is not part of this ESLint configuration.
import { loadFont } from "@remotion/google-fonts/Inter";
import { ReelEditor, REEL_FPS, REEL_HEIGHT, REEL_WIDTH, defaultReelProps } from "./compositions/ReelEditor";
import {
  LONGFORM_FPS,
  LONGFORM_HEIGHT,
  LONGFORM_WIDTH,
  LongformEditor,
  defaultLongformProps,
} from "./compositions/LongformEditor";
import { totalDurationFrames } from "./compositions/caption-layout";

loadFont("normal", { weights: ["400", "700", "800"] }).catch(() => undefined);

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="reel-editor"
        component={ReelEditor}
        durationInFrames={300}
        fps={REEL_FPS}
        width={REEL_WIDTH}
        height={REEL_HEIGHT}
        defaultProps={defaultReelProps}
        calculateMetadata={({ props }: { props: unknown }) => {
          const p = props as typeof defaultReelProps;
          return {
            durationInFrames: Math.max(15, totalDurationFrames(p.segments, p.inserts, REEL_FPS)),
            fps: REEL_FPS,
            width: REEL_WIDTH,
            height: REEL_HEIGHT,
          };
        }}
      />
      <Composition
        id="longform-editor"
        component={LongformEditor}
        durationInFrames={900}
        fps={LONGFORM_FPS}
        width={LONGFORM_WIDTH}
        height={LONGFORM_HEIGHT}
        defaultProps={defaultLongformProps}
        calculateMetadata={({ props }: { props: unknown }) => {
          const p = props as typeof defaultLongformProps;
          return {
            durationInFrames: Math.max(30, totalDurationFrames(p.keep, p.inserts, LONGFORM_FPS)),
            fps: LONGFORM_FPS,
            width: LONGFORM_WIDTH,
            height: LONGFORM_HEIGHT,
          };
        }}
      />
    </>
  );
};
