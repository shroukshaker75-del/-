import { readJson } from "@/server/http/body";
import { getCurrentUser } from "@/server/auth/session";
import { recordHumanPublishingApproval } from "@ai-marketing-os/db";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { aggregateAssetStatus, buildDispatchKey, DispatchBodySchema } from "@ai-marketing-os/domain";
import { requireOrg, orgErrorResponse, OrgAccessError } from "@/server/tenancy/org";
import { getReplay, setReplay } from "@/features/publishing/server/idempotency";
import { getPublishableAccounts } from "@/features/publishing/server/accounts";

// Human approve-and-schedule use case shared by both existing dispatch routes.
const DISPLAY_TO_PLATFORM: Record<string, string> = {
  Instagram: "INSTAGRAM",
  YouTube: "YOUTUBE",
  Facebook: "FACEBOOK",
  LinkedIn: "LINKEDIN",
};

const DEFAULT_PLATFORMS = ["Facebook", "Instagram", "YouTube", "LinkedIn"];

export async function dispatchVideo(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
  short = false,
) {
  if (req.headers.get("x-human-publishing-approval") !== "true") return NextResponse.json({ error: "HUMAN_APPROVAL_REQUIRED", message: "Confirm the reviewed content and destinations." }, { status: 409 });
  const human = await getCurrentUser();
  if (!human) return NextResponse.json({ error: "HUMAN_APPROVAL_REQUIRED" }, { status: 401 });
  const { id } = await params;

  let organizationId: string;
  try {
    ({ organizationId } = await requireOrg(req, { minRole: "MEMBER" }));
  } catch (error) {
    if (error instanceof OrgAccessError) return orgErrorResponse(error);
    throw error;
  }

  const video = await prisma.mediaAsset.findFirst({
    where: { id, organizationId, kind: "VIDEO" },
    select: {
      id: true,
      businessBrainId: true,
      contentAssetId: true,
      url: true,
      prompt: true,
      meta: true,
    },
  });
  if (!video) {
    return NextResponse.json({ error: short ? "Reel not found" : "Video not found" }, { status: 404 });
  }
  if (!video.url) {
    return NextResponse.json(
      { error: "VIDEO_NOT_READY", message: "This video has no render yet — generate it first." },
      { status: 409 },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    // body optional — defaults to all platforms
  }
  const parsed = DispatchBodySchema.safeParse(rawBody ?? {});
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "Invalid dispatch body." },
      { status: 400 },
    );
  }
  const body = parsed.data;
  if (body.platforms?.some(platform => !(platform in DISPLAY_TO_PLATFORM))) return NextResponse.json({ error: "UNSUPPORTED_PLATFORM" }, { status: 400 });
  const requested =
    body.platforms && body.platforms.length > 0
      ? body.platforms.filter((p) => p in DISPLAY_TO_PLATFORM)
      : DEFAULT_PLATFORMS;

  const bodyCaption = (body.caption ?? "").trim().slice(0, 2200);
  const bodyHashtags = (body.hashtags ?? [])
    .map((t) => t.trim().replace(/^#+/, "").toLowerCase())
    .filter((t) => t.length > 0)
    .slice(0, 30);

  let scheduledFor = new Date();
  if (typeof body.scheduledFor === "string" && body.scheduledFor.trim().length > 0) {
    const parsed = new Date(body.scheduledFor);
    if (!Number.isNaN(parsed.getTime())) scheduledFor = parsed;
  }

  const accounts = await getPublishableAccounts(organizationId);
  const onlyIds = new Set((body.accountIds ?? []).map((s) => s.trim()).filter(Boolean));
  if (onlyIds.size > 0) {
    const known = new Set(accounts.map((account) => account.id));
    const missing = [...onlyIds].filter((id) => !known.has(id));
    if (missing.length > 0) {
      return NextResponse.json(
        {
          error: "ACCOUNT_NOT_CONNECTED",
          message: `Connect the selected account with OAuth first — it is not active or has no token: ${missing.join(", ")}.`,
          accountIds: missing,
        },
        { status: 400 },
      );
    }
    const requestedPlatforms = new Set(requested.map((display) => DISPLAY_TO_PLATFORM[display]));
    const mismatched = accounts.filter(
      (account) => onlyIds.has(account.id) && !requestedPlatforms.has(account.platform),
    );
    if (mismatched.length > 0) {
      return NextResponse.json(
        {
          error: "PLATFORM_MISMATCH",
          message: "One or more selected accounts are not on the platforms you chose for this post.",
        },
        { status: 400 },
      );
    }
  }
  const scopedAccounts = onlyIds.size > 0 ? accounts.filter((a) => onlyIds.has(a.id)) : accounts;
  const accountsByPlatform = new Map<string, string[]>();
  for (const acc of scopedAccounts) {
    const list = accountsByPlatform.get(acc.platform) ?? [];
    list.push(acc.id);
    accountsByPlatform.set(acc.platform, list);
  }

  const caption =
    bodyCaption ||
    (typeof video.meta === "object" &&
    video.meta &&
    "caption" in video.meta &&
    typeof (video.meta as { caption?: unknown }).caption === "string"
      ? ((video.meta as { caption: string }).caption ?? "")
      : video.prompt);

  const headerKey = req.headers.get("Idempotency-Key")?.trim();
  const clientKey =
    (headerKey && headerKey.length >= 8 && headerKey.length <= 128 ? headerKey : null) ??
    (body.idempotencyKey && body.idempotencyKey.length >= 8 ? body.idempotencyKey : null);
  const replayKey = `dispatch:${organizationId}:${
    clientKey ??
    buildDispatchKey({
      organizationId,
      reelId: video.id,
      platforms: requested,
      accountIds: [...onlyIds].sort(),
      scheduledFor: scheduledFor.toISOString(),
      caption,
    })
  }`;
  const replayHit = getReplay(replayKey);
  if (replayHit) {
    return NextResponse.json(replayHit.body, {
      status: replayHit.status,
      headers: { ...replayHit.headers, "X-Idempotent-Replayed": "true" },
    });
  }
  const hashtags =
    bodyHashtags.length > 0
      ? bodyHashtags
      : typeof video.meta === "object" &&
        video.meta &&
        "hashtags" in video.meta &&
        Array.isArray((video.meta as { hashtags?: unknown }).hashtags)
      ? ((video.meta as { hashtags: string[] }).hashtags ?? [])
      : [];

  try {
    const result = await prisma.$transaction(async (tx) => {
      if (bodyCaption || bodyHashtags.length > 0) {
        const mergedMeta = {
          ...((video.meta ?? {}) as Record<string, unknown>),
          ...(bodyCaption ? { caption: bodyCaption } : {}),
          ...(bodyHashtags.length > 0 ? { hashtags: bodyHashtags } : {}),
        } as unknown as Prisma.InputJsonValue;
        await tx.mediaAsset.update({
          where: { id: video.id },
          data: { meta: mergedMeta },
        });
      }
      let contentAssetId = video.contentAssetId;
      if (!contentAssetId) {
        const created = await tx.contentAsset.create({
          data: {
            organizationId,
            businessBrainId: video.businessBrainId,
            type: short ? "INSTAGRAM_REEL" : "VIDEO",
            tone: "PROFESSIONAL",
            hook: caption.slice(0, 120) || video.prompt.slice(0, 120) || "AI-generated video",
            body: caption || video.prompt,
            why: "Dispatched from Video Studio so the render can be scheduled.",
            pillar: "Awareness",
            status: "APPROVED",
            approvedAt: new Date(),
          },
          select: { id: true },
        });
        contentAssetId = created.id;
        await tx.mediaAsset.update({
          where: { id: video.id },
          data: { contentAssetId: created.id },
        });
      }

      const dispatched: Array<{
        targetId: string;
        assetId: string;
        platform: string;
        accountId: string;
        scheduledFor: string;
      }> = [];
      const skipped: Array<{ platform: string; reason: string }> = [];
      let already = 0;

      for (const display of requested) {
        const platform = DISPLAY_TO_PLATFORM[display];
        const accountIds = accountsByPlatform.get(platform) ?? [];
        if (accountIds.length === 0) {
          skipped.push({ platform: display, reason: `no active ${platform.toLowerCase()} account` });
          continue;
        }
        const existingTargets = await tx.publishTarget.findMany({
          where: { contentAssetId, mediaAssetId: video.id },
          select: { socialAccountId: true },
        });
        const existingAccounts = new Set(existingTargets.map((t) => t.socialAccountId));
        for (const accountId of accountIds) {
          if (existingAccounts.has(accountId)) {
            already += 1;
            continue;
          }
          const target = await tx.publishTarget.upsert({
            where: {
              contentAssetId_socialAccountId: {
                contentAssetId,
                socialAccountId: accountId,
              },
            },
            update: {
              status: "SCHEDULED",
              scheduledFor,
              caption,
              hashtags: hashtags.length > 0 ? (hashtags as Prisma.InputJsonValue) : Prisma.JsonNull,
              mediaAssetId: video.id,
            },
            create: {
              organizationId,
              businessBrainId: video.businessBrainId,
              contentAssetId,
              socialAccountId: accountId,
              status: "SCHEDULED",
              scheduledFor,
              caption,
              hashtags: hashtags.length > 0 ? (hashtags as Prisma.InputJsonValue) : Prisma.JsonNull,
              mediaAssetId: video.id,
            },
            select: { id: true, socialAccountId: true, scheduledFor: true },
          });
          await recordHumanPublishingApproval(tx, organizationId, target.id, human.id);
          dispatched.push({
            targetId: target.id,
            assetId: contentAssetId,
            platform,
            accountId: target.socialAccountId,
            scheduledFor: (target.scheduledFor ?? new Date()).toISOString(),
          });
          existingAccounts.add(accountId);
        }
      }

      if (dispatched.length > 0) {
        const allTargets = await tx.publishTarget.findMany({
          where: { contentAssetId },
          select: { status: true },
        });
        const aggregate = aggregateAssetStatus(allTargets, "APPROVED");
        await tx.contentAsset.update({
          where: { id: contentAssetId },
          data: { status: aggregate as "DRAFT" | "APPROVED" | "SUPERSEDED" },
        });
      }

      return { contentAssetId, dispatched, skipped, already };
    });

    const responseBody = {
      ...(short ? { reelId: video.id } : { videoId: video.id }),
      ...result,
      message:
        result.dispatched.length > 0
          ? `${result.dispatched.length} dispatch slot(s) created.`
          : result.already > 0
            ? "Already dispatched to the calendar."
            : "Nothing to dispatch.",
    };
    setReplay(replayKey, 200, responseBody);
    return NextResponse.json(responseBody, { status: 200 });
  } catch (error) {
    console.error(
      "[media/video dispatch] failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      { error: "DISPATCH_FAILED", message: error instanceof Error ? error.message : "Direct dispatch failed" },
      { status: 500 },
    );
  }
}
