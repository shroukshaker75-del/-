// ─── Edit-engine router: Remotion vs legacy ffmpeg ───────────────────────────
// Old ffmpeg code is NEVER deleted — it stays as the automatic fallback.
// LEGACY_EDIT_ENGINE="false" enables Remotion for the supported op subset
// (trim / cut / insert-video / captions). Anything advanced (silence-cut,
// overlay-PiP b-roll, denoise, music, blur-pad) or any Remotion failure
// routes back to ffmpeg with an honest warning in the response.

export function isRemotionEditEnabled(): boolean {
  // Remotion-first by default; set LEGACY_EDIT_ENGINE="true" to force the
  // old ffmpeg path. Either way every Remotion failure falls back to ffmpeg
  // with an honest warning, so edits never hard-break.
  return process.env.LEGACY_EDIT_ENGINE?.trim().toLowerCase() !== "true";
}

export interface RouteDecision {
  /** True → run the legacy ffmpeg path. */
  legacy: boolean;
  warnings: string[];
}

const REMOTION_ONLY_CLAIM =
  "This edit needs an op Remotion does not render yet — used the ffmpeg engine.";

export function decideReelTrim(): RouteDecision {
  if (!isRemotionEditEnabled()) return { legacy: true, warnings: [] };
  return { legacy: false, warnings: [] };
}

export function decideReelInsert(kind: "video" | "still" | "image"): RouteDecision {
  if (!isRemotionEditEnabled()) return { legacy: true, warnings: [] };
  // Stills must first become video clips (imageToVideoClip); the Remotion
  // path stages the rendered clip bytes, so both kinds are supported.
  void kind;
  return { legacy: false, warnings: [] };
}

export function decideRestyle(): RouteDecision {
  if (!isRemotionEditEnabled()) return { legacy: true, warnings: [] };
  return { legacy: false, warnings: [] };
}

export interface EditRunOps {
  silenceEnabled?: boolean;
  denoiseEnabled?: boolean;
  musicEnabled?: boolean;
  youtubeOutput?: boolean;
  /** Any b-roll (insert splices need download+stage support — phase 2). */
  hasBroll?: boolean;
  autoBrollEnabled?: boolean;
}

export function decideEditRun(ops: EditRunOps): RouteDecision {
  if (!isRemotionEditEnabled()) return { legacy: true, warnings: [] };
  const unsupported: string[] = [];
  if (ops.silenceEnabled) unsupported.push("silence-cut");
  if (ops.denoiseEnabled) unsupported.push("denoise");
  if (ops.musicEnabled) unsupported.push("music-mix");
  if (ops.youtubeOutput) unsupported.push("youtube-blur-pad");
  if (ops.hasBroll) unsupported.push("b-roll");
  if (ops.autoBrollEnabled) unsupported.push("auto-b-roll");
  if (unsupported.length > 0) {
    return { legacy: true, warnings: [`${REMOTION_ONLY_CLAIM} (${unsupported.join(", ")}).`] };
  }
  return { legacy: false, warnings: [] };
}
