"use client";

// ─── Remotion Player preview for the 9:16 reel editor ────────────────────────
// Same props object the server renders (what you see is what renders).
// Loaded through RemotionPreviewLoader so a missing @remotion/player install
// shows guidance instead of crashing the studio.

import { Player } from "@remotion/player";
import { ReelEditor } from "../../../../../remotion/compositions/ReelEditor";
import { REEL_FPS, REEL_HEIGHT, REEL_WIDTH, reelTotalFrames, type ReelEditorProps } from "@/features/short-video/contracts/remotion";

export function ReelPreviewPlayer({ inputProps }: { inputProps: ReelEditorProps }) {
  return (
    <Player
      component={ReelEditor}
      inputProps={inputProps}
      durationInFrames={reelTotalFrames(inputProps)}
      compositionWidth={REEL_WIDTH}
      compositionHeight={REEL_HEIGHT}
      fps={REEL_FPS}
      controls
      loop
      clickToPlay
      acknowledgeRemotionLicense
      style={{ width: "100%", maxWidth: 300, aspectRatio: "9 / 16", borderRadius: 24, overflow: "hidden" }}
    />
  );
}
