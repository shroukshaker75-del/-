import { readJson } from "@/server/http/body";
import { getCurrentUser } from "@/server/auth/session";
import { recordHumanPublishingApproval } from "@ai-marketing-os/db";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { Prisma } from "@ai-marketing-os/db";
import { ScheduleRequestSchema, aggregateAssetStatus, warmupDailyCap } from "@ai-marketing-os/domain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { hasStoredToken } from "@/features/publishing/server/accounts";
import { checkRateLimit, rateLimitResponse } from "@/server/security/rate-limit";

// POST /api/content/:id/schedule — schedule release slots (Feature 20)
//
// Body: { targets: [{ accountId, scheduledFor, caption?, hashtags?,
//        cta?, mediaAssetId?, campaignId? }] }
//
// Only an APPROVED asset can be scheduled (409 ASSET_NOT_APPROVED). Each slot
// upserts the (contentAssetId, socialAccountId) PublishTarget — one slot per
// account — flipping it to SCHEDULED with the slot's metadata. After the
// transaction the asset status recomputes (any SCHEDULED → SCHEDULED).

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const rl = await checkRateLimit("PUBLISH", req);
  if (!rl.allowed) return rateLimitResponse(rl.resetMs);

  if (req.headers.get("x-human-publishing-approval") !== "true") return NextResponse.json({ error: "HUMAN_APPROVAL_REQUIRED", message: "Confirm the reviewed content and destinations." }, { status: 409 });
  const human = await getCurrentUser();
  if (!human) return NextResponse.json({ error: "HUMAN_APPROVAL_REQUIRED" }, { status: 401 });
  const { id } = await params;

  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = ScheduleRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  const asset = await prisma.contentAsset.findFirst({
    where: { id, organizationId },
    select: { id: true, status: true, businessBrainId: true },
  });
  if (!asset) {
    return NextResponse.json({ error: "Asset not found" }, { status: 404 });
  }
  if (asset.status !== "APPROVED") {
    return NextResponse.json(
      {
        error: "ASSET_NOT_APPROVED",
        message: `Only an APPROVED asset can be scheduled (found ${asset.status}). Approve it first, then schedule.`,
      },
      { status: 409 },
    );
  }

  const slots = parsed.data.targets;

  // ─── Resolve + validate org-scoped refs (accounts, media, campaign) ───────
  const accountIds = slots.map((s) => s.accountId);
  const accounts = await prisma.socialAccount.findMany({
    where: { id: { in: accountIds }, organizationId, status: "ACTIVE", platform: { in: ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "LINKEDIN"] } },
    select: {
      id: true,
      username: true,
      platform: true,
      token: true,
      warmupStatus: true,
      warmupCurrentDay: true,
    },
  });
  const publishable = accounts.filter((a) => hasStoredToken(a.token));
  const foundAccounts = new Set(publishable.map((a) => a.id));
  const missingAccounts = accountIds.filter((a) => !foundAccounts.has(a));
  if (missingAccounts.length > 0) {
    return NextResponse.json(
      {
        error: "ACCOUNT_NOT_CONNECTED",
        message: `Connect ${missingAccounts.length === 1 ? "this account" : "these accounts"} with OAuth first — they are not active or have no token: ${missingAccounts.join(", ")}.`,
        accountIds: missingAccounts,
      },
      { status: 400 },
    );
  }

  // ─── Warm-up daily caps (Phase 2 auto-ramp, per-platform) ─────────────────
  // Accounts with warmupStatus IN_PROGRESS may only schedule up to
  // warmupDailyCap(currentDay, platform) posts per calendar day (YouTube /
  // LinkedIn stay at 1/day all week 1; X/Threads allow more). ?forceWarmup=1
  // bypasses (user override).
  const forceWarmup = new URL(req.url).searchParams.get("forceWarmup") === "1";
  const warming = accounts.filter((a) => a.warmupStatus === "IN_PROGRESS");
  if (warming.length > 0 && !forceWarmup) {
    const capByAccount = new Map(
      warming.map((a) => [a.id, warmupDailyCap(a.warmupCurrentDay, a.platform)]),
    );
    // Count already-scheduled targets on the same calendar day (UTC date part).
    const dayKey = (d: Date) => d.toISOString().slice(0, 10);
    const slotDays = slots.map((s) => ({ accountId: s.accountId, day: dayKey(new Date(s.scheduledFor)) }));
    const _days = [...new Set(slotDays.map((s) => s.day))];
    const existing = await prisma.publishTarget.findMany({
      where: {
        organizationId,
        socialAccountId: { in: warming.map((a) => a.id) },
        status: { in: ["QUEUED", "SCHEDULED", "PUBLISHING", "PUBLISHED"] },
      },
      select: { socialAccountId: true, scheduledFor: true, contentAssetId: true },
    });
    const usedByKey = new Map<string, number>();
    for (const row of existing) {
      if (!row.scheduledFor) continue;
      // Exclude the row this very upsert would overwrite (same asset+account).
      if (row.contentAssetId === asset.id) continue;
      const key = `${row.socialAccountId}:${dayKey(row.scheduledFor)}`;
      usedByKey.set(key, (usedByKey.get(key) ?? 0) + 1);
    }
    const violations: Array<{ accountId: string; username: string; day: string; cap: number; used: number }> = [];
    for (const slot of slotDays) {
      const cap = capByAccount.get(slot.accountId);
      if (cap === undefined) continue;
      const key = `${slot.accountId}:${slot.day}`;
      const used = usedByKey.get(key) ?? 0;
      if (used + 1 > cap) {
        const acc = warming.find((a) => a.id === slot.accountId);
        violations.push({
          accountId: slot.accountId,
          username: acc?.username ?? slot.accountId,
          day: slot.day,
          cap,
          used,
        });
      }
      usedByKey.set(key, (usedByKey.get(key) ?? 0) + 1);
    }
    if (violations.length > 0) {
      return NextResponse.json(
        {
          error: "WARMUP_CAP_EXCEEDED",
          message: `Warm-up limit: ${violations.map((v) => `${v.username} allows ${v.cap}/day on ${v.day} (${v.used} already scheduled)`).join("; ")}. Finish the warm-up checklist to lift caps, or retry with ?forceWarmup=1 to override.`,
          violations,
        },
        { status: 409 },
      );
    }
  }

  const mediaIds = slots
    .map((s) => s.mediaAssetId)
    .filter((m): m is string => Boolean(m));
  if (mediaIds.length > 0) {
    const media = await prisma.mediaAsset.findMany({
      where: { id: { in: mediaIds }, organizationId },
      select: { id: true, kind: true, status: true },
    });
    const foundMedia = new Set(media.map((m) => m.id));
    const missingMedia = mediaIds.filter((m) => !foundMedia.has(m));
    if (missingMedia.length > 0) {
      return NextResponse.json(
        {
          error: "SCHEDULE_MEDIA_INVALID",
          message: `Unknown media asset(s) for this organization: ${missingMedia.join(", ")}`,
        },
        { status: 400 },
      );
    }
    const incomplete = media.filter(
      (m) => m.kind !== "VIDEO" || m.status !== "COMPLETED",
    );
    if (incomplete.length > 0) {
      return NextResponse.json(
        {
          error: "SCHEDULE_MEDIA_INVALID",
          message: `Media asset(s) must be a completed video to schedule: ${incomplete.map((m) => m.id).join(", ")}`,
        },
        { status: 400 },
      );
    }
  }

  const campaignIds = slots
    .map((s) => s.campaignId)
    .filter((c): c is string => Boolean(c));
  if (campaignIds.length > 0) {
    const campaigns = await prisma.campaign.findMany({
      where: { id: { in: campaignIds }, organizationId },
      select: { id: true },
    });
    const foundCampaigns = new Set(campaigns.map((c) => c.id));
    const missingCampaigns = campaignIds.filter((c) => !foundCampaigns.has(c));
    if (missingCampaigns.length > 0) {
      return NextResponse.json(
        {
          error: "SCHEDULE_CAMPAIGN_INVALID",
          message: `Unknown campaign(s) for this organization: ${missingCampaigns.join(", ")}`,
        },
        { status: 400 },
      );
    }
  }

  // ─── Upsert every slot atomically, then recompute the asset aggregate ─────
  try {
    const targets = await prisma.$transaction(async (tx) => {
      const upserted: Array<{
        id: string;
        socialAccountId: string;
        status: string;
        scheduledFor: Date | null;
      }> = [];

      for (const slot of slots) {
        const row = await tx.publishTarget.upsert({
          where: {
            contentAssetId_socialAccountId: {
              contentAssetId: asset.id,
              socialAccountId: slot.accountId,
            },
          },
          update: {
            status: "SCHEDULED",
            scheduledFor: new Date(slot.scheduledFor),
            caption: slot.caption ?? null,
            hashtags: (slot.hashtags ?? null) as Prisma.InputJsonValue,
            cta: slot.cta ?? null,
            mediaAssetId: slot.mediaAssetId ?? null,
            campaignId: slot.campaignId ?? null,
            publishedAt: null,
            externalPostId: null,
            error: null,
          },
          create: {
            organizationId,
            businessBrainId: asset.businessBrainId,
            contentAssetId: asset.id,
            socialAccountId: slot.accountId,
            status: "SCHEDULED",
            scheduledFor: new Date(slot.scheduledFor),
            caption: slot.caption ?? null,
            hashtags: (slot.hashtags ?? null) as Prisma.InputJsonValue,
            cta: slot.cta ?? null,
            mediaAssetId: slot.mediaAssetId ?? null,
            campaignId: slot.campaignId ?? null,
          },
          select: {
            id: true,
            socialAccountId: true,
            status: true,
            scheduledFor: true,
          },
        });
        await recordHumanPublishingApproval(tx, organizationId, row.id, human.id);
        upserted.push(row);
      }

      // Recompute asset aggregate inside the same transaction: any SCHEDULED
      // target → asset SCHEDULED.
      const allTargets = await tx.publishTarget.findMany({
        where: { contentAssetId: asset.id },
        select: { status: true },
      });
      const aggregate = aggregateAssetStatus(allTargets, "APPROVED");
      await tx.contentAsset.updateMany({
        where: { id: asset.id },
        data: { status: aggregate as Prisma.ContentAssetUpdateManyMutationInput["status"] },
      });

      return upserted;
    });

    return NextResponse.json(
      { assetId: asset.id, status: "SCHEDULED", targets },
      { status: 200 },
    );
  } catch (error) {
    console.error(
      "[schedule] failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      { error: "SCHEDULE_FAILED", message: error instanceof Error ? error.message : "Scheduling failed" },
      { status: 500 },
    );
  }
}