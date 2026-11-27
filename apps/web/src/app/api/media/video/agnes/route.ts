import { AGNES_ASPECT_PRESETS } from "@/features/short-video/contracts/generation";
import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { writeMediaFile } from "@ai-marketing-os/domain";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import {
  agnesConfigured,
  agnesVideoModel,
  buildSystematicAgnesPrompt,
  extractProductNames,
  renderAgnesVideo,
  type AgnesAspectId,
  type AgnesRenderResult,
} from "@/features/short-video/server/agnes-video";
import { normalizeVideoType } from "@/features/short-video/server/youtube-video";
import {
  DURATION_VARIANCE_SECONDS,
  concatVideos,
  finalizeVideo,
  probeVideoBuffer,
  toImageDataUri,
} from "@/features/short-video/server/video-postprocess";

// POST /api/media/video/agnes — generate an AI video with Agnes (text2video or
// img2video). Second generator alongside the ffmpeg studio: Agnes renders a
// real diffusion video from a prompt on its free tier, asynchronously.
// Body: { prompt (≥10 chars), aspectRatio? ("16:9" | "9:16" | "1:1",
//        default "16:9"), targetSeconds? (1-300, default 60),
//        frameRate? (1-60, default 24), image? (optional img2video reference:
//        "/api/media/file/:id" library/upload id — inline-sent as a data URI
//        so it works from localhost — or any public http(s) image URL),
//        captions? (burn auto-generated subtitles at the bottom of the final
//        video — the transcript is derived from the brief, no user text
//        required), captionsText? (optional subtitle override),
//        organizationId? }
//
// The job is async: create a PENDING row and answer 202 now; a background
// poller runs the "generate-to-fill" engine:
//   1. The user's prompt is sent to Agnes verbatim for the first take.
//   2. The return is probed with ffprobe (Agnes maps requests to a shorter
//      clip, e.g. 40s back for a 60s request). If the total is more than
//      10s under target (variance), ANOTHER fresh take is generated to fill
//      the remaining seconds (continuation prompt), and the takes are
//      concatenated. Within ±10s the clip is pushed up as-is — no regen.
//   3. Only a return that overshoots target+variance gets trimmed.
//   4. Captions engine: when captions:true, the transcript (prompt by default,
//      or captionsText) is burned once as timed subtitles at the bottom of the
//      composed clip.
// Shared engine: apps/web/src/lib/video-postprocess.ts.
// Rows use type YOUTUBE_VIDEO + meta.source "agnes" so they land in the Video
// Studio library next to the platform videos. No strategy gate.

export const runtime = "nodejs";

// A free-tier Agnes job produces roughly a 5–10s clip. Long targets (up to 5
// minutes) are reached by stitching fresh takes, so cap the number of jobs to
// protect the free quota.
const MAX_TAKES = 60;
// Global timeout for the entire background render (50 minutes)
// This prevents videos from staying PENDING forever if Agnes has persistent issues.
// Extended to accommodate long queue-full retries (up to ~35 min per take).
const GLOBAL_RENDER_TIMEOUT_MS = 50 * 60 * 1000;

function agnesTakeFrameCount(remainingSeconds: number): number {
  return remainingSeconds <= 8 ? 121 : 241;
}

function agnesContinuationPrompt(basePrompt: string): string {
  return `${basePrompt} Continue this exact scene seamlessly where the previous shot ended — same subject, lighting, and framing, extending the action.`;
}

/**
 * Resolves the img2video reference into something Agnes can actually use.
 * Local media ids (/api/media/file/:id — image library or uploaded product
 * photo) are org-scope validated first. Then, in priority order:
 *   1. Public host configured (APP_URL / NEXT_PUBLIC_APP_URL) → return the
 *      absolute URL and let Agnes download it from the deployed origin.
 *   2. Otherwise inline the file as a base64 data URI. Agnes supports data
 *      URIs (verified live), so img2video works even from a localhost dev box
 *      where Agnes could never reach https://localhost.
 *   3. Last resort → an absolute URL from the request origin (may be
 *      unreachable for remote hosts; still the best we have).
 * External http(s) URLs pass through unchanged.
 */
async function resolveAgnesImageReference(
  req: NextRequest,
  organizationId: string,
  ref: string,
): Promise<{ url: string | null; dataUri: string | null; status: 400 | null }> {
  const trimmed = ref.trim();
  if (trimmed.length === 0) return { url: null, dataUri: null, status: null };
  if (/^https?:\/\//i.test(trimmed))
    return { url: trimmed, dataUri: null, status: null };

  const match = /^\/api\/media\/file\/([A-Za-z0-9_-]+)$/.exec(trimmed);
  if (!match) {
    return { url: null, dataUri: null, status: 400 };
  }
  const [, fileId] = match;
  const asset = await prisma.mediaAsset.findFirst({
    where: { id: fileId, organizationId, kind: "IMAGE" },
    select: { id: true, filePath: true },
  });
  const upload = asset
    ? null
    : await prisma.productImage.findFirst({
        where: { id: fileId, organizationId },
        select: { id: true, filePath: true },
      });
  if (!asset && !upload) return { url: null, dataUri: null, status: 400 };

  const filePath = asset?.filePath ?? upload?.filePath;
  const publicBase =
    process.env.APP_URL?.trim() || process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (publicBase && /^https:\/\//i.test(publicBase)) {
    return {
      url: `${publicBase.replace(/\/+$/, "")}/api/media/file/${fileId}`,
      dataUri: null,
      status: null,
    };
  }
  if (filePath) {
    const dataUri = await toImageDataUri(filePath);
    if (dataUri) return { url: null, dataUri, status: null };
  }
  return {
    url: `${req.nextUrl.origin}/api/media/file/${fileId}`,
    dataUri: null,
    status: null,
  };
}

interface ComposedAgnesResult {
  ok: boolean;
  buffer?: Buffer;
  takeCount: number;
  takeDurations: number[];
  totalSeconds: number;
  videoId?: string;
  taskId?: string;
  model?: string;
  renderError?: { error?: string; message?: string };
}

/** "Generate-to-fill": probe each Agnes take, refill the gap with fresh takes
 *  until within variance of the target, then concatenate into one clip. */
async function composeAgnesToDuration(opts: {
  prompt: string;
  image?: string;
  width: number;
  height: number;
  frameRate: number;
  targetSeconds: number;
}): Promise<ComposedAgnesResult> {
  const takes: Buffer[] = [];
  const takeDurations: number[] = [];
  let total = 0;
  let takeIndex = 0;
  let videoId: string | undefined;
  let taskId: string | undefined;
  let model: string | undefined;
  const renderDeadline = Date.now() + GLOBAL_RENDER_TIMEOUT_MS;

  // NOTE: at least ONE take is always generated (do-while semantics via the
  // takeIndex === 0 clause): a small target within variance of zero (e.g.
  // the 10s UI minimum with ±10s variance) must still produce a clip —
  // otherwise concatVideos([]) fails on an empty list file.
  while (
    (takeIndex === 0 ||
      total < opts.targetSeconds - DURATION_VARIANCE_SECONDS) &&
    takeIndex < MAX_TAKES &&
    Date.now() < renderDeadline
  ) {
    const remaining = Math.max(1, opts.targetSeconds - total);
    const numFrames = agnesTakeFrameCount(remaining);
    const render = await renderAgnesVideo({
      prompt:
        takeIndex === 0 ? opts.prompt : agnesContinuationPrompt(opts.prompt),
      width: opts.width,
      height: opts.height,
      numFrames,
      frameRate: opts.frameRate,
      ...(opts.image ? { image: opts.image } : {}),
      maxWaitMs: 12 * 60_000,
    });
    if (!render.ok || !render.videoBytes) {
      return {
        ok: false,
        takeCount: takeIndex,
        takeDurations,
        totalSeconds: total,
        videoId,
        taskId,
        renderError: { error: render.error, message: render.message },
      };
    }
    const probed = await probeVideoBuffer(render.videoBytes);
    const dur =
      probed.durationSeconds > 0
        ? probed.durationSeconds
        : Math.round(numFrames / opts.frameRate);
    takes.push(render.videoBytes);
    takeDurations.push(dur);
    total += dur;
    videoId = render.videoId ?? videoId;
    taskId = render.taskId ?? taskId;
    // Capture the model used (from the first successful take)
    const modelUsed = (render as AgnesRenderResult & { model?: string }).model;
    if (modelUsed && !model) model = modelUsed;
    takeIndex += 1;

    if (total >= opts.targetSeconds - DURATION_VARIANCE_SECONDS) break;
  }

  // Check if we exited due to global timeout
  if (Date.now() >= renderDeadline) {
    return {
      ok: false,
      takeCount: takeIndex,
      takeDurations,
      totalSeconds: total,
      videoId,
      taskId,
      renderError: {
        error: "GLOBAL_RENDER_TIMEOUT",
        message: `Agnes render timed out after ${Math.round(GLOBAL_RENDER_TIMEOUT_MS / 60_000)} minutes. The video may be stuck in a pending state.`,
      },
    };
  }

  const composed = await concatVideos(takes);
  return {
    ok: true,
    buffer: composed.buffer,
    takeCount: takeIndex,
    takeDurations,
    totalSeconds: composed.durationSeconds,
    videoId,
    taskId,
    model,
  };
}

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const body = (rawBody ?? {}) as {
    prompt?: unknown;
    aspectRatio?: unknown;
    targetSeconds?: unknown;
    frameRate?: unknown;
    image?: unknown;
    videoType?: unknown;
    captions?: unknown;
    captionsText?: unknown;
    captionStyle?: unknown;
    rowType?: unknown;
  };
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (prompt.length < 10) {
    return NextResponse.json(
      {
        error: "PROMPT_TOO_SHORT",
        message: "Describe the video in at least 10 characters.",
      },
      { status: 400 },
    );
  }
  const aspect: AgnesAspectId =
    typeof body.aspectRatio === "string" &&
    AGNES_ASPECT_PRESETS.some((p) => p.id === body.aspectRatio)
      ? (body.aspectRatio as AgnesAspectId)
      : "16:9";
  const preset =
    AGNES_ASPECT_PRESETS.find((p) => p.id === aspect) ??
    AGNES_ASPECT_PRESETS[0];
  const targetSeconds =
    typeof body.targetSeconds === "number" &&
    Number.isFinite(body.targetSeconds)
      ? Math.min(300, Math.max(1, Math.round(body.targetSeconds)))
      : 60;
  const frameRate =
    typeof body.frameRate === "number" && Number.isFinite(body.frameRate)
      ? Math.min(60, Math.max(1, Math.round(body.frameRate)))
      : 24;
  const image = typeof body.image === "string" ? body.image.trim() : "";
  const videoType = normalizeVideoType(body.videoType);
  // Per-take frame count is decided by the fill engine per remaining gap.
  const wantCaptions = body.captions !== false && Boolean(body.captions);
  const captionsText =
    typeof body.captionsText === "string" ? body.captionsText.trim() : "";
  // Subtitle placement + motion from the studio chooser (bottom/viral
  // defaults keep old clients identical). Validated strictly — garbage in
  // falls back instead of breaking the burn.
  const rawStyle =
    body.captionStyle && typeof body.captionStyle === "object"
      ? (body.captionStyle as { position?: unknown; animation?: unknown })
      : {};
  const captionPosition = rawStyle.position === "top" ? "top" : "lower-third";
  const captionAnimation =
    rawStyle.animation === "karaoke"
      ? "karaoke"
      : rawStyle.animation === "fade"
        ? "fade"
        : "word-pop";
  // Where the finished render lands: the Video Studio library (YOUTUBE_VIDEO,
  // 16:9 default) or the Reels/Shorts gallery (INSTAGRAM_REEL, 9:16).
  const rowType =
    body.rowType === "INSTAGRAM_REEL" ? "INSTAGRAM_REEL" : "YOUTUBE_VIDEO";

  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      {
        error:
          "Organization required (x-organization-id header or organizationId in body)",
        message:
          "No workspace selected — pick a business in the sidebar and try again.",
      },
      { status: 403 },
    );
  }

  let brain;
  try {
    brain = await getBusinessBrain(organizationId);
  } catch (error) {
    console.error(
      "[media/video/agnes] business-brain lookup failed:",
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

  if (!agnesConfigured()) {
    return NextResponse.json(
      {
        error: "AGNES_NOT_CONFIGURED",
        message:
          "Set AGNES_API_KEY — get a free key at platform.agnes-ai.com/settings/apiKeys.",
      },
      { status: 503 },
    );
  }

  // img2video reference: library image / uploaded product photo / public URL.
  // Local references are org-scope validated, then handed to Agnes as either
  // an absolute URL (public host configured), a base64 data URI (dev-friendly,
  // Agnes never has to reach us), or the request-origin absolute URL.
  const resolvedImage = await resolveAgnesImageReference(
    req,
    organizationId,
    image,
  );
  if (resolvedImage.status === 400) {
    return NextResponse.json(
      {
        error: "IMAGE_REF_NOT_FOUND",
        message:
          "That image isn't in your library or uploads — pick another or paste a public image URL.",
      },
      { status: 400 },
    );
  }

  // Systematic prompt: user's verbatim intent + video style + quality/brand directives.
  const systematicPrompt = buildSystematicAgnesPrompt(prompt, {
    businessName: brain.businessName,
    industry: brain.industry,
    businessDescription: brain.businessDescription ?? undefined,
    products: extractProductNames(brain.productsServices),
    videoType,
  });

  let assetId: string;
  try {
    const pending = await prisma.mediaAsset.create({
      data: {
        organizationId,
        businessBrainId: brain.id,
        kind: "VIDEO",
        type: rowType,
        status: "PENDING",
        prompt,
        meta: {
          source: "agnes",
          model: agnesVideoModel(),
          aspectRatio: preset.id,
          width: preset.width,
          height: preset.height,
          targetSeconds,
          variance: DURATION_VARIANCE_SECONDS,
          frameRate,
          videoType,
          image: image.trim() || null,
          enhancedPrompt: systematicPrompt,
          captions: wantCaptions,
          captionsText: wantCaptions ? captionsText || prompt : null,
          captionStyle: wantCaptions
            ? { position: captionPosition, animation: captionAnimation }
            : null,
          caption: wantCaptions ? captionsText || prompt : null,
          hashtags: [] as string[],
        } as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
    assetId = pending.id;
  } catch (error) {
    console.error(
      "[media/video/agnes] failed to create asset row:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      { error: "AGNES_PERSIST_FAILED" },
      { status: 500 },
    );
  }

  // Background render: the request answers 202 now; this promise settles the
  // row to COMPLETED/FAILED minutes later. Never throws (all paths persist).
  void (async () => {
    try {
      // Generate-to-fill engine: probe each Agnes take, top up the gap with
      // fresh takes until within variance of the target, then concatenate.
      const composed = await composeAgnesToDuration({
        prompt: systematicPrompt,
        ...(resolvedImage.url ? { image: resolvedImage.url } : {}),
        ...(resolvedImage.dataUri ? { image: resolvedImage.dataUri } : {}),
        width: preset.width,
        height: preset.height,
        frameRate,
        targetSeconds,
      });
      if (!composed.ok || !composed.buffer) {
        await prisma.mediaAsset.update({
          where: { id: assetId },
          data: {
            status: "FAILED",
            error:
              composed.renderError?.message ??
              composed.renderError?.error ??
              "Agnes render failed.",
          },
        });
        return;
      }
      // Shared engine (lib/video-postprocess.ts): trim only when badly over
      // target+variance, then burn captions once on the composed clip.
      const post = await finalizeVideo(composed.buffer, {
        targetSeconds,
        ...(wantCaptions
          ? {
              captions: {
                text: captionsText || prompt,
                style: { position: captionPosition, animation: captionAnimation },
              },
            }
          : {}),
      });
      if (!post.ok || !post.buffer) {
        await prisma.mediaAsset.update({
          where: { id: assetId },
          data: {
            status: "FAILED",
            error: post.message ?? post.error ?? "Post-processing failed.",
          },
        });
        return;
      }
      const stored = await writeMediaFile(
        organizationId,
        assetId,
        "mp4",
        post.buffer,
      );
      await prisma.mediaAsset.update({
        where: { id: assetId },
        data: {
          status: "COMPLETED",
          url: stored.url,
          filePath: stored.filePath,
          meta: {
            source: "agnes",
            model: composed.model ?? agnesVideoModel(),
            videoId: composed.videoId ?? null,
            taskId: composed.taskId ?? null,
            aspectRatio: preset.id,
            width: preset.width,
            height: preset.height,
            targetSeconds,
            variance: DURATION_VARIANCE_SECONDS,
            frameRate,
            videoType,
            takeCount: composed.takeCount,
            takeDurations: composed.takeDurations,
            totalSeconds: composed.totalSeconds,
            durationSeconds: post.durationSeconds ?? composed.totalSeconds,
            trimmed: post.trimmed ?? false,
            captions: post.captions ?? [],
            captionsText: wantCaptions ? captionsText || prompt : null,
            image: image.trim() || null,
            enhancedPrompt: systematicPrompt,
            contentType: "video/mp4",
          } as unknown as Prisma.InputJsonValue,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[media/video/agnes] background render failed:", message);
      await prisma.mediaAsset
        .update({
          where: { id: assetId },
          data: { status: "FAILED", error: message.slice(0, 500) },
        })
        .catch(() => undefined);
    }
  })();

  return NextResponse.json(
    {
      assetId,
      status: "PENDING",
      model: agnesVideoModel(),
      aspectRatio: preset.id,
      width: preset.width,
      height: preset.height,
      targetSeconds,
      variance: DURATION_VARIANCE_SECONDS,
      frameRate,
      videoType,
      captions: wantCaptions,
    },
    { status: 202 },
  );
}
