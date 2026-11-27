import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { aggregateAssetStatus, buildDispatchKey, DispatchBodySchema } from "@ai-marketing-os/domain";
import { requireOrg, orgErrorResponse, OrgAccessError } from "@/lib/org";
import { getReplay, setReplay } from "@/lib/dispatch-idempotency";
import { getPublishableAccounts } from "@/lib/social-gate";

// POST /api/media/video/ai-shorts/:id/dispatch — Direct Dispatch a finished
// reel into the publishing calendar (PublishTarget pipeline, see /calendar).
//
// Body: { platforms?: ("TikTok" | "Instagram" | "YouTube")[], caption?: string,
//   hashtags?: string[] } — the enabled destination channels plus the editor's
// caption/hashtag overrides from the Reels studio. Defaults to all three
// platforms when omitted. Caption/hashtag overrides win over stored meta AND
// are persisted back to the reel. Platforms with no ACTIVE org account are
// skipped with a reason.
//
// The reel is a MediaAsset (kind VIDEO / type INSTAGRAM_REEL). Scheduling needs
// a ContentAsset, so the route lazily creates one the first time (status
// APPROVED, the caption as hook/body) and links it via MediaAsset.contentAssetId
// — the same "reel = content" provenance the repurpose worker already uses.
// Then one SCHEDULED PublishTarget row is upserted per target account, carrying
// the caption, hashtags and the media asset. The asset aggregate recomputes to
// SCHEDULED inside the same transaction. Already-dispatched assets are reported,
// not re-dispatched (idempotent).

const DISPLAY_TO_PLATFORM: Record<string, string> = {
  TikTok: "TIKTOK",
  Instagram: "INSTAGRAM",
  YouTube: "YOUTUBE",
  Facebook: "FACEBOOK",
};

const DEFAULT_PLATFORMS = ["TikTok", "Instagram", "YouTube"];

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  // Dispatch writes PublishTarget rows and flips asset state: any workspace
  // member may do it, but cross-tenant calls are refused (403) via requireOrg.
  let organizationId: string;
  try {
    ({ organizationId } = await requireOrg(req, { minRole: "MEMBER" }));
  } catch (error) {
    if (error instanceof OrgAccessError) return orgErrorResponse(error);
    throw error;
  }

  const reel = await prisma.mediaAsset.findFirst({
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
  if (!reel) {
    return NextResponse.json({ error: "Reel not found" }, { status: 404 });
  }
  if (!reel.url) {
    return NextResponse.json(
      { error: "REEL_NOT_READY", message: "This reel has no render yet — generate it first." },
      { status: 409 },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    // body optional — defaults to all platforms
  }
  // Phase 4.1 contract-first: malformed bodies are 400s, not silent defaults.
  const parsed = DispatchBodySchema.safeParse(rawBody ?? {});
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "Invalid dispatch body." },
      { status: 400 },
    );
  }
  const body = parsed.data;
  const requested =
    body.platforms && body.platforms.length > 0
      ? body.platforms.filter((p) => p in DISPLAY_TO_PLATFORM)
      : DEFAULT_PLATFORMS;

  // Caption/hashtag overrides from the Reels Studio editor. When provided
  // they win over the stored meta AND are persisted back to the reel, so the
  // gallery, future dispatches, and the calendar all see the edited copy.
  const bodyCaption = (body.caption ?? "").trim().slice(0, 2200);
  const bodyHashtags = (body.hashtags ?? [])
    .map((t) => t.trim().replace(/^#+/, "").toLowerCase())
    .filter((t) => t.length > 0)
    .slice(0, 30);

  // Optional client-chosen publish time. Falls back to now so old clients
  // without the datetime picker keep working.
  let scheduledFor = new Date();
  if (typeof body.scheduledFor === "string" && body.scheduledFor.trim().length > 0) {
    const parsed = new Date(body.scheduledFor);
    if (!Number.isNaN(parsed.getTime())) scheduledFor = parsed;
  }

  const accounts = await getPublishableAccounts(organizationId);
  // Optional single-account targeting: when accountIds is provided, narrow to
  // those ids (still org-scoped, ACTIVE, token-backed). Omitted → all.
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
    (typeof reel.meta === "object" &&
    reel.meta &&
    "caption" in reel.meta &&
    typeof (reel.meta as { caption?: unknown }).caption === "string"
      ? ((reel.meta as { caption: string }).caption ?? "")
      : reel.prompt);

  // Phase 4.1 replay safety: explicit client key wins, otherwise derive a
  // deterministic key from the intent — identical replays converge instead of
  // duplicating slots.
  const headerKey = req.headers.get("Idempotency-Key")?.trim();
  const clientKey =
    (headerKey && headerKey.length >= 8 && headerKey.length <= 128 ? headerKey : null) ??
    (body.idempotencyKey && body.idempotencyKey.length >= 8 ? body.idempotencyKey : null);
  const replayKey = `dispatch:${organizationId}:${
    clientKey ??
    buildDispatchKey({
      organizationId,
      reelId: reel.id,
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
      : typeof reel.meta === "object" &&
          reel.meta &&
          "hashtags" in reel.meta &&
          Array.isArray((reel.meta as { hashtags?: unknown }).hashtags)
        ? ((reel.meta as { hashtags: string[] }).hashtags ?? [])
        : [];

  try {
    const result = await prisma.$transaction(async (tx) => {
      // Persist editor overrides to the reel first: the gallery caption,
      // future dispatches, and re-renders all read from stored meta.
      if (bodyCaption || bodyHashtags.length > 0) {
        const mergedMeta = {
          ...((reel.meta ?? {}) as Record<string, unknown>),
          ...(bodyCaption ? { caption: bodyCaption } : {}),
          ...(bodyHashtags.length > 0 ? { hashtags: bodyHashtags } : {}),
        } as unknown as Prisma.InputJsonValue;
        await tx.mediaAsset.update({
          where: { id: reel.id },
          data: { meta: mergedMeta },
        });
      }
      let contentAssetId = reel.contentAssetId;
      if (!contentAssetId) {
        const created = await tx.contentAsset.create({
          data: {
            organizationId,
            businessBrainId: reel.businessBrainId,
            type: "INSTAGRAM_REEL",
            tone: "PROFESSIONAL",
            hook: caption.slice(0, 120) || reel.prompt.slice(0, 120) || "AI-generated reel",
            body: caption || reel.prompt,
            why: "Auto-created from Reels Studio Direct Dispatch so the render can be scheduled.",
            pillar: "Awareness",
            status: "APPROVED",
            approvedAt: new Date(),
          },
          select: { id: true },
        });
        contentAssetId = created.id;
        await tx.mediaAsset.update({
          where: { id: reel.id },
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
        // Phase 4.1: per-account existence — the old global count misreported
        // "already" across platforms. Upsert stays as the race-safe writer.
        const existingTargets = await tx.publishTarget.findMany({
          where: { contentAssetId, mediaAssetId: reel.id },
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
              mediaAssetId: reel.id,
            },
            create: {
              organizationId,
              businessBrainId: reel.businessBrainId,
              contentAssetId,
              socialAccountId: accountId,
              status: "SCHEDULED",
              scheduledFor,
              caption,
              hashtags: hashtags.length > 0 ? (hashtags as Prisma.InputJsonValue) : Prisma.JsonNull,
              mediaAssetId: reel.id,
            },
            select: { id: true, socialAccountId: true, scheduledFor: true },
          });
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
      reelId: reel.id,
      ...result,
      message:
        result.dispatched.length > 0
          ? `${result.dispatched.length} dispatch slot(s) created.`
          : result.already > 0
            ? "Already dispatched to the calendar."
            : "Nothing to dispatch.",
    };
    // Phase 4.1: cache the success so an identical replay returns the same
    // answer without re-executing.
    setReplay(replayKey, 200, responseBody);
    return NextResponse.json(responseBody, { status: 200 });
  } catch (error) {
    console.error(
      "[ai-shorts dispatch] failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      { error: "DISPATCH_FAILED", message: error instanceof Error ? error.message : "Direct dispatch failed" },
      { status: 500 },
    );
  }
}