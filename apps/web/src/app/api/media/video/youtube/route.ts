import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { writeMediaFile } from "@ai-marketing-os/domain";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { pexelsConfigured } from "@/features/short-video/server/pexels-shorts";
import {
  VIDEO_PLATFORMS,
  aspectForPlatform,
  normalizeVideoType,
  type VideoPlatform,
} from "@/features/short-video/server/youtube-video";
import { renderYoutubeVideo } from "@/features/short-video/server/youtube-video";
import { sweepStalePendingVideos } from "@/features/short-video/server/stale-video-sweep";

// POST /api/media/video/youtube — generate a minutes-long platform video.
// Body: { prompt (≥10 chars), targetMinutes? (1-5, default 2),
//         platform? (youtube|facebook|tiktok|instagram, default youtube),
//         videoType? (one of the 11 VIDEO_TYPES, default FACELESS),
//         organizationId? }
//
// The platform is chosen BEFORE creation and drives the shape: YouTube and
// Facebook render 16:9 landscape, TikTok and Instagram render 9:16 vertical,
// and Gemini styles the title/description for the destination feed.
// Gemini plans chapters, Pexels footage + neural voiceover + burned-in
// captions are rendered per chapter with ffmpeg and concatenated. Rendering
// takes minutes, so the flow is async: PENDING row → 202 → background render
// settles the row to COMPLETED/FAILED. No strategy gate — like Reels Studio,
// assets carry the prompt as evidence.
//
// GET — the org's platform videos (meta.source = "youtube-ai"), newest first.

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const body = (rawBody ?? {}) as {
    prompt?: unknown;
    targetMinutes?: unknown;
    platform?: unknown;
    videoType?: unknown;
  };
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (prompt.length < 10) {
    return NextResponse.json(
      { error: "PROMPT_TOO_SHORT", message: "Describe the video in at least 10 characters." },
      { status: 400 },
    );
  }
  const targetMinutes =
    typeof body.targetMinutes === "number" && Number.isFinite(body.targetMinutes)
      ? Math.min(5, Math.max(1, Math.round(body.targetMinutes)))
      : 2;
  const platform: VideoPlatform =
    typeof body.platform === "string" &&
    (VIDEO_PLATFORMS as readonly string[]).includes(body.platform)
      ? (body.platform as VideoPlatform)
      : "youtube";
  const aspectRatio = aspectForPlatform(platform);
  const videoType = normalizeVideoType(body.videoType);

  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      {
        error: "Organization required (x-organization-id header or organizationId in body)",
        message: "No workspace selected — pick a business in the sidebar and try again.",
      },
      { status: 403 },
    );
  }

  let brain;
  try {
    brain = await getBusinessBrain(organizationId);
  } catch (error) {
    console.error(
      "[media/video/youtube] business-brain lookup failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      {
        error: "BUSINESS_BRAIN_LOOKUP_FAILED",
        message: "Could not load the business workspace.",
      },
      { status: 500 },
    );
  }
  if (!brain) return brainMissingResponse();

  if (!pexelsConfigured()) {
    return NextResponse.json(
      {
        error: "PEXELS_NOT_CONFIGURED",
        message: "Set PEXELS_API_KEY (free at pexels.com/api) for stock footage (+ GEMINI_API_KEY for AI scripts).",
      },
      { status: 503 },
    );
  }

  let assetId: string;
  try {
    const pending = await prisma.mediaAsset.create({
      data: {
        organizationId,
        businessBrainId: brain.id,
        kind: "VIDEO",
        type: "YOUTUBE_VIDEO",
        status: "PENDING",
        prompt,
        meta: {
          source: "youtube-ai",
          targetMinutes,
          platform,
          videoType,
          aspectRatio,
        } as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
    assetId = pending.id;
  } catch (error) {
    console.error(
      "[media/video/youtube] failed to create asset row:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "YOUTUBE_PERSIST_FAILED" }, { status: 500 });
  }

  // Background render: the request answers 202 now; this promise settles the
  // row to COMPLETED/FAILED minutes later. Never throws (all paths persist).
  void (async () => {
    try {
      const result = await renderYoutubeVideo(organizationId, prompt, targetMinutes, { platform, videoType });
      if (!result.ok || !result.videoBytes) {
        const raw = result.message ?? result.error ?? "Render failed.";
        // Translate the two infrastructure failures into actions — a raw
        // PEXELS_KEY_INVALID / TTS string in the library tells the user nothing.
        const friendly = raw.includes("PEXELS_KEY_INVALID")
          ? "No stock footage: the Pexels API key was rejected (401). Get a free key at pexels.com/api, set PEXELS_API_KEY, restart the server, and retry."
          : raw.includes("TTS_UNAVAILABLE")
            ? `Voiceover service unreachable (${raw.slice(0, 180)}). Retry later for narration.`
            : raw;
        await prisma.mediaAsset.update({
          where: { id: assetId },
          data: { status: "FAILED", error: friendly.slice(0, 500) },
        });
        return;
      }
      const stored = await writeMediaFile(organizationId, assetId, "mp4", result.videoBytes);
      await prisma.mediaAsset.update({
        where: { id: assetId },
        data: {
          status: "COMPLETED",
          url: stored.url,
          filePath: stored.filePath,
          meta: {
            source: "youtube-ai",
            targetMinutes,
            platform: result.platform ?? platform,
            videoType: result.videoType ?? videoType,
            aspectRatio: result.aspectRatio ?? aspectRatio,
            durationSeconds: result.durationSeconds ?? null,
            videoTitle: result.title ?? null,
            description: result.description ?? null,
            hashtags: result.hashtags ?? [],
            chapters: result.chapters ?? [],
            voiceLang: result.voiceLang ?? null,
            voice: result.voice ?? null,
            voiceFailed: result.voiceFailed ?? null,
            contentType: "video/mp4",
          } as unknown as Prisma.InputJsonValue,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[media/video/youtube] background render failed:", message);
      await prisma.mediaAsset
        .update({ where: { id: assetId }, data: { status: "FAILED", error: message.slice(0, 500) } })
        .catch(() => undefined);
    }
  })();

  return NextResponse.json({ assetId, status: "PENDING", targetMinutes, platform, videoType, aspectRatio }, { status: 202 });
}

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  try {
    // Settle corpses from dead background renders (server restart mid-job)
    // so the library never shows eternal "Rendering…" — covers both the
    // platform engine and Agnes rows (both are type YOUTUBE_VIDEO).
    await sweepStalePendingVideos(organizationId);
    const assets = await prisma.mediaAsset.findMany({
      where: { organizationId, kind: "VIDEO", type: "YOUTUBE_VIDEO" },
      orderBy: { createdAt: "desc" },
      take: 30,
      select: {
        id: true,
        status: true,
        url: true,
        prompt: true,
        meta: true,
        error: true,
        createdAt: true,
      },
    });
    return NextResponse.json({ videos: assets }, { status: 200 });
  } catch (error) {
    console.error(
      "[media/video/youtube] list failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "YOUTUBE_LIST_FAILED" }, { status: 500 });
  }
}
