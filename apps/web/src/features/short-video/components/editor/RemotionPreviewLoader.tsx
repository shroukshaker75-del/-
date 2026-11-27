"use client";

// ─── Lazy Remotion preview loader ────────────────────────────────────────────
// Dynamic-imports the Player preview so the studio works before
// @remotion/player is installed: failures render guidance, never a crash.

import { useEffect, useState } from "react";
import type { ReelEditorProps } from "@/features/short-video/contracts/remotion";

export function RemotionPreviewLoader({ inputProps }: { inputProps: ReelEditorProps }) {
  const [PlayerComp, setPlayerComp] = useState<React.ComponentType<{
    inputProps: ReelEditorProps;
  }> | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    import("./ReelPreviewPlayer")
      .then((m) => {
        if (live) setPlayerComp(() => m.ReelPreviewPlayer);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, []);

  if (failed) {
    return (
      <p className="rounded-lg bg-amber-500/10 p-3 text-[11px] text-amber-500">
        Remotion preview is not installed yet — run `pnpm install` then `pnpm --filter
        @ai-marketing-os/web remotion:bundle`. Trim + caption controls below still work (server
        falls back to ffmpeg until then).
      </p>
    );
  }
  if (!PlayerComp) {
    return <p className="p-3 text-[11px] text-muted-foreground">Loading Remotion preview…</p>;
  }
  return <PlayerComp inputProps={inputProps} />;
}
