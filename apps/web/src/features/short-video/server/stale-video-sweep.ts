import { prisma } from "@ai-marketing-os/db";

// ─── Stale-pending video sweep ────────────────────────────────────────────
// Video renders run as fire-and-forget background promises (the API answers
// 202 immediately). If the server restarts or the process dies mid-render,
// nothing ever settles the row — it sits in PENDING forever and the library
// shows "Rendering…" eternally. The client has a 30-minute local mask for
// this, but the corpse row stays PENDING server-side across refreshes.
//
// The fix: every library listing sweeps PENDING video rows older than the
// threshold and marks them FAILED with a retry hint. Called from the GET
// list endpoints (the page polls GET while anything renders, so the sweep
// runs exactly when it matters). Threshold (60 min) sits above the slowest
// legitimate render — Agnes caps itself at 35 min, YouTube chapter renders
// finish well inside an hour — so a healthy job is never killed.

const STALE_AFTER_MS = 60 * 60 * 1000;

const STALE_MESSAGE =
  "Render was interrupted before it finished (the server restarted or the background job stalled). " +
  "Nothing was lost — press Generate to try again.";

/** Fail corpses; returns how many rows were settled. Never throws. */
export async function sweepStalePendingVideos(organizationId: string): Promise<number> {
  try {
    const cutoff = new Date(Date.now() - STALE_AFTER_MS);
    const settled = await prisma.mediaAsset.updateMany({
      where: {
        organizationId,
        kind: "VIDEO",
        type: "YOUTUBE_VIDEO",
        status: "PENDING",
        createdAt: { lt: cutoff },
      },
      data: { status: "FAILED", error: STALE_MESSAGE },
    });
    if (settled.count > 0) {
      console.log(`[video-sweep] settled ${settled.count} stale PENDING video(s) for org ${organizationId}`);
    }
    return settled.count;
  } catch (error) {
    console.error(
      "[video-sweep] failed:",
      error instanceof Error ? error.message : String(error),
    );
    return 0;
  }
}
