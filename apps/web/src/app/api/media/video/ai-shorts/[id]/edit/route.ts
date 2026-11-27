import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { writeMediaFile } from "@ai-marketing-os/domain";
import { readFile } from "node:fs/promises";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { probeVideoBuffer, trimClipRange } from "@/features/short-video/server/video-postprocess";
import { decideReelTrim } from "@/features/short-video/server/remotion/engine-router";

// POST /api/media/video/ai-shorts/:id/edit — Reels Studio editor save.
//
// Body: {
//   trimStartSeconds?: number, trimEndSeconds?: number (optional range cut),
//   caption?: string, hashtags?: string[] (persisted copy edit),
// }
//
// Only COMPLETED INSTAGRAM_REEL rows with a file on disk. Trim re-cuts the
// file in place (same storage key, so previews/exports keep working) and the
// probed length + edit history land in meta. Caption/hashtag edits persist to
// meta so the gallery, dispatches, and calendar all see the new copy.
// Burned-in word captions are pixels — they move with the trim untouched.

export const runtime = "nodejs";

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
    select: { id: true, status: true, filePath: true, meta: true, prompt: true },
  });
  if (!reel) {
    return NextResponse.json({ error: "Reel not found" }, { status: 404 });
  }
  if (reel.status !== "COMPLETED" || !reel.filePath) {
    return NextResponse.json(
      { error: "REEL_NOT_READY", message: "Only finished renders can be edited." },
      { status: 409 },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const body = (rawBody ?? {}) as {
    trimStartSeconds?: unknown;
    trimEndSeconds?: unknown;
    caption?: unknown;
    hashtags?: unknown;
  };
  const trimStart =
    typeof body.trimStartSeconds === "number" && Number.isFinite(body.trimStartSeconds)
      ? Math.max(0, body.trimStartSeconds)
      : 0;
  const trimEnd =
    typeof body.trimEndSeconds === "number" && Number.isFinite(body.trimEndSeconds)
      ? body.trimEndSeconds
      : null;
  const caption =
    typeof body.caption === "string" ? body.caption.trim().slice(0, 2200) : null;
  const hashtags = Array.isArray(body.hashtags)
    ? body.hashtags
        .filter((t): t is string => typeof t === "string")
        .map((t) => t.trim().replace(/^#+/, "").toLowerCase())
        .filter((t) => t.length > 0)
        .slice(0, 30)
    : null;

  const wantsTrim = trimStart > 0 || trimEnd !== null;
  if (!wantsTrim && caption === null && hashtags === null) {
    return NextResponse.json(
      { error: "NOTHING_TO_EDIT", message: "Provide a trim range and/or caption copy." },
      { status: 400 },
    );
  }

  let source: Buffer;
  try {
    source = await readFile(reel.filePath);
  } catch {
    return NextResponse.json(
      { error: "MEDIA_FILE_MISSING", message: "The render file is gone from disk." },
      { status: 410 },
    );
  }
  const probed = await probeVideoBuffer(source);
  const sourceDuration = probed.durationSeconds > 0 ? probed.durationSeconds : 0;
  const end = trimEnd ?? sourceDuration;
  if (wantsTrim) {
    if (sourceDuration <= 0) {
      return NextResponse.json(
        { error: "PROBE_FAILED", message: "Could not measure the render length." },
        { status: 500 },
      );
    }
    if (end <= trimStart || end - trimStart < 0.5 || end > sourceDuration + 0.25) {
      return NextResponse.json(
        {
          error: "INVALID_TRIM",
          message: `Trim range must sit inside 0–${sourceDuration.toFixed(1)}s and keep at least 0.5s.`,
        },
        { status: 400 },
      );
    }
  }

  try {
    let buffer = source;
    let durationSeconds = sourceDuration;
    // Editing engine: Remotion first (trim as a keep-segment render), legacy
    // ffmpeg trim on any failure. Caption/hashtag edits persist to meta either
    // way; burned-in word captions are pixels and move with the trim untouched.
    let renderer: "remotion" | "ffmpeg" = "ffmpeg";
    let renderWarning: string | undefined;
    if (wantsTrim) {
      const decision = decideReelTrim();
      if (!decision.legacy) {
        try {
          const { renderReelTrim } = await import("@/features/short-video/server/remotion/edit-render");
          const out = await renderReelTrim(source, trimStart, end);
          buffer = out.buffer;
          durationSeconds = out.durationSeconds;
          renderer = "remotion";
        } catch (error) {
          renderWarning = `Remotion trim failed (${error instanceof Error ? error.message.slice(0, 160) : String(error).slice(0, 160)}) — used the ffmpeg engine.`;
          console.error("[ai-shorts edit] remotion failed, falling back to ffmpeg:", renderWarning);
        }
      }
      if (renderer === "ffmpeg") {
        const trimmed = await trimClipRange(source, trimStart, end);
        buffer = trimmed.buffer;
        durationSeconds = trimmed.durationSeconds;
      }
    }

    const stored = await writeMediaFile(organizationId, reel.id, "mp4", buffer);
    const prevMeta = (reel.meta ?? {}) as Record<string, unknown>;
    const history = Array.isArray(prevMeta.editHistory)
      ? (prevMeta.editHistory as unknown[]).slice(-9)
      : [];
    if (wantsTrim) {
      history.push({
        trimStartSeconds: trimStart,
        trimEndSeconds: end,
        durationSeconds,
        editedAt: new Date().toISOString(),
      });
    }
    const meta = {
      ...prevMeta,
      ...(caption !== null ? { caption } : {}),
      ...(hashtags !== null ? { hashtags } : {}),
      ...(wantsTrim ? { durationSeconds, editHistory: history, renderer } : {}),
    } as unknown as Prisma.InputJsonValue;

    const updated = await prisma.mediaAsset.update({
      where: { id: reel.id },
      data: { url: stored.url, filePath: stored.filePath, meta },
      select: { id: true, url: true, status: true, meta: true },
    });
    return NextResponse.json(
      {
        assetId: updated.id,
        status: updated.status,
        url: updated.url,
        durationSeconds: wantsTrim ? durationSeconds : undefined,
        ...(wantsTrim ? { renderer, ...(renderWarning ? { warning: renderWarning } : {}) } : {}),
      },
      { status: 200 },
    );
  } catch (error) {
    console.error(
      "[ai-shorts edit] failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      { error: "EDIT_FAILED", message: error instanceof Error ? error.message : "Could not save the edit." },
      { status: 500 },
    );
  }
}
