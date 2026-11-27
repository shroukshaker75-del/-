import { readFormData } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { writeMediaFile } from "@ai-marketing-os/domain";
import { readFile } from "node:fs/promises";
import { resolveOrganizationId } from "@/server/tenancy/org";
import {
  imageToVideoClip,
  insertClipAt,
  probeVideoBuffer,
  sliceSegment,
} from "@/features/short-video/server/video-postprocess";
import { decideReelInsert } from "@/features/short-video/server/remotion/engine-router";

// POST /api/media/video/ai-shorts/:id/insert — insert editing for Reels Studio.
// Multipart FormData: file (MP4 video or JPG/PNG/WebP image, ≤25MB),
// atSeconds (cut point), imageDurationSeconds (1–10, images only).
//
// The reel is cut at `atSeconds` and the upload lands between the halves:
// [0..at] + upload + [at..end]. Everything is normalized to 1080x1920 so any
// upload shape merges cleanly. Like trim, the merge writes back to the same
// storage key and appends meta history — the original cut is replaced, so
// only merge when sure.

export const runtime = "nodejs";

const MAX_BYTES = 25 * 1024 * 1024;

function kindOf(file: File): "video" | "image" | null {
  if (file.type === "video/mp4" || /\.mp4$/i.test(file.name)) return "video";
  if (
    file.type === "image/jpeg" ||
    file.type === "image/png" ||
    file.type === "image/webp" ||
    /\.(jpe?g|png|webp)$/i.test(file.name)
  ) {
    return "image";
  }
  return null;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  const reel = await prisma.mediaAsset.findFirst({
    where: { id, organizationId, kind: "VIDEO", type: "INSTAGRAM_REEL" },
    select: { id: true, status: true, filePath: true, meta: true },
  });
  if (!reel) {
    return NextResponse.json({ error: "Reel not found" }, { status: 404 });
  }
  if (reel.status !== "COMPLETED" || !reel.filePath) {
    return NextResponse.json(
      { error: "REEL_NOT_READY", message: "Only finished renders can take inserts." },
      { status: 409 },
    );
  }

  let form: FormData;
  try {
    form = await readFormData(req);
  } catch {
    return NextResponse.json({ error: "Invalid multipart body" }, { status: 400 });
  }
  const file = form.get("file");
  const atRaw = form.get("atSeconds");
  const imgDurRaw = form.get("imageDurationSeconds");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: "NO_FILE", message: "Attach a video or picture first." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "FILE_TOO_BIG", message: "Keep inserts under 25 MB." }, { status: 400 });
  }
  const kind = kindOf(file);
  if (!kind) {
    return NextResponse.json(
      { error: "BAD_TYPE", message: "Use MP4 video or JPG/PNG/WebP picture." },
      { status: 400 },
    );
  }
  const at = Number(atRaw);
  if (!Number.isFinite(at) || at < 0) {
    return NextResponse.json({ error: "BAD_CUT", message: "Pick where to cut first (playhead)." }, { status: 400 });
  }
  const imgDur = Number(imgDurRaw);
  const imageSeconds =
    kind === "image" ? (Number.isFinite(imgDur) ? Math.min(10, Math.max(1, imgDur)) : 3) : 0;

  let base: Buffer;
  try {
    base = await readFile(reel.filePath);
  } catch {
    return NextResponse.json(
      { error: "MEDIA_FILE_MISSING", message: "The render file is gone from disk." },
      { status: 410 },
    );
  }
  const upload = Buffer.from(await file.arrayBuffer());

  try {
    let middle: Buffer;
    let middleKind: "video" | "still" = "video";
    if (kind === "image") {
      middle = (await imageToVideoClip(upload, imageSeconds)).buffer;
      middleKind = "still";
    } else {
      const probed = await probeVideoBuffer(upload);
      if (!probed.hasVideo) {
        return NextResponse.json(
          { error: "BAD_VIDEO", message: "That file has no video track." },
          { status: 400 },
        );
      }
      const useSeconds = probed.durationSeconds > 120 ? 120 : probed.durationSeconds;
      middle = await sliceSegment(upload, 0, useSeconds);
    }

    // Editing engine: Remotion insert render first (timeline splice), legacy
    // ffmpeg concat on any failure. Stills ride in as normalized video clips.
    const decision = decideReelInsert(middleKind);
    let renderer: "remotion" | "ffmpeg" = "ffmpeg";
    let renderWarning: string | undefined;
    const mergeWithLegacy = async (): Promise<{ buffer: Buffer; durationSeconds: number }> => {
      const legacy = await insertClipAt(base, at, middle);
      return { buffer: legacy.buffer, durationSeconds: legacy.durationSeconds };
    };
    let merged: { buffer: Buffer; durationSeconds: number };
    if (!decision.legacy) {
      try {
        const { renderReelInsert } = await import("@/features/short-video/server/remotion/edit-render");
        const out = await renderReelInsert(base, at, middle, middleKind);
        merged = { buffer: out.buffer, durationSeconds: out.durationSeconds };
        renderer = "remotion";
      } catch (error) {
        renderWarning = `Remotion insert failed (${error instanceof Error ? error.message.slice(0, 160) : String(error).slice(0, 160)}) — used the ffmpeg engine.`;
        console.error("[ai-shorts insert] remotion failed, falling back to ffmpeg:", renderWarning);
        merged = await mergeWithLegacy();
      }
    } else {
      merged = await mergeWithLegacy();
    }
    const stored = await writeMediaFile(organizationId, reel.id, "mp4", merged.buffer);

    const prevMeta = (reel.meta ?? {}) as Record<string, unknown>;
    const history = Array.isArray(prevMeta.editHistory)
      ? (prevMeta.editHistory as unknown[]).slice(-9)
      : [];
    history.push({
      insertAtSeconds: at,
      insertKind: kind,
      insertFileName: file.name.slice(0, 80),
      durationSeconds: merged.durationSeconds,
      editedAt: new Date().toISOString(),
    });
    await prisma.mediaAsset.update({
      where: { id: reel.id },
      data: {
        url: stored.url,
        filePath: stored.filePath,
        meta: {
          ...prevMeta,
          durationSeconds: merged.durationSeconds,
          editHistory: history,
          renderer,
        } as unknown as Prisma.InputJsonValue,
      },
    });

    return NextResponse.json(
      {
        assetId: reel.id,
        url: stored.url,
        durationSeconds: merged.durationSeconds,
        renderer,
        ...(renderWarning ? { warning: renderWarning } : {}),
        message: `Inserted ${kind === "image" ? "picture" : "video part"} at ${at.toFixed(1)}s.`,
      },
      { status: 200 },
    );
  } catch (error) {
    console.error(
      "[ai-shorts insert] failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      { error: "INSERT_FAILED", message: error instanceof Error ? error.message : "Could not merge the insert." },
      { status: 500 },
    );
  }
}
