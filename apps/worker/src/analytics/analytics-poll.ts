import { Queue, Worker } from "bullmq";
import type IORedis from "ioredis";
import { prisma, Prisma } from "@ai-marketing-os/db";
import {
  normalizeFacebookInsights,
  normalizeInstagramInsights,
  normalizeLinkedInMetrics,
  normalizeTikTokInsights,
  withDerivedMetrics,
  type PostAnalyticsSnapshot,
} from "@ai-marketing-os/domain";
import { getAdapterForPlatform } from "../publishing/platforms/registry";
import { fallbackBrainId } from "../publishing/shared";

// ─── Feature 25: Analytics Poll ──────────────────────────────────────────────
// Hourly (or manual) sweep: for each PUBLISHED target with an externalPostId
// whose analytics snapshot is missing or ≥1h stale, fetch from the adapter,
// normalize to the domain snapshot, compute derived rates, and upsert one
// PostAnalytics row per (target, day). Capped at 50 targets per run.

export const ANALYTICS_QUEUE_NAME = "analytics-poll";

export interface AnalyticsPollJobData {
  /** When set, poll just this one target (manual refresh). */
  publishTargetId?: string;
  organizationId?: string;
}

const ANALYTICS_STALE_MS = 60 * 60 * 1000;

export function createAnalyticsPollWorker(connection: IORedis): Worker {
  const worker = new Worker(
    ANALYTICS_QUEUE_NAME,
    async (job) => {
      await handleAnalyticsPoll(job.data as AnalyticsPollJobData);
    },
    { connection, lockDuration: 300_000 },
  );
  return worker;
}

export async function ensureAnalyticsPollJob(connection: IORedis): Promise<void> {
  const queue = new Queue(ANALYTICS_QUEUE_NAME, {
    connection,
    defaultJobOptions: { removeOnComplete: true, removeOnFail: 200 },
  });
  await queue.upsertJobScheduler("analytics-poll-hourly", { every: 3_600_000 }, {
    name: "poll",
    data: {},
  }).catch(() => {});
  await queue.close().catch(() => {});
}

async function handleAnalyticsPoll(data: AnalyticsPollJobData): Promise<void> {
  const single = data.publishTargetId ? { id: data.publishTargetId } : undefined;

  const targets = await prisma.publishTarget.findMany({
    where: {
      status: "PUBLISHED",
      externalPostId: { not: null },
      ...single,
      ...(single
        ? {}
        : {
            OR: [
              { analyticsFetchedAt: null },
              { analyticsFetchedAt: { lte: new Date(Date.now() - ANALYTICS_STALE_MS) } },
            ],
          }),
    },
    take: 50,
    include: {
      socialAccount: true,
      organization: { select: { id: true, businessBrain: { select: { id: true } } } },
    },
  });

  for (const target of targets) {
    const platform = target.socialAccount.platform;
    const adapter = getAdapterForPlatform(platform);
    if (!adapter.getAnalytics) continue;

    if (!target.externalPostId) continue;

    let raw: Record<string, unknown> | null = null;
    try {
      raw = await adapter.getAnalytics({
        platform,
        accountId: target.socialAccount.accountId,
        accessToken: target.socialAccount.token,
        externalPostId: target.externalPostId,
      });
    } catch (error) {
      console.warn(`[analytics] poll failed for ${target.id} (${platform}): ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (!raw) {
      console.log(`[analytics] no data for ${target.id} (${platform}); will retry next cycle`);
      continue;
    }

    const snapshot = normalizeForPlatform(platform, raw);
    const enriched = withDerivedMetrics(snapshot as PostAnalyticsSnapshot);
    const organizationId = target.organizationId;
    const businessBrainId =
      target.organization.businessBrain?.id ?? (await fallbackBrainId(organizationId));
    if (!businessBrainId) {
      console.warn(`[analytics] no business brain for org ${organizationId}; skipping ${target.id}`);
      continue;
    }

    const now = new Date();
    const snap = now;
    await prisma.$transaction([
      prisma.postAnalytics.upsert({
        where: { publishTargetId_snapshotDate: { publishTargetId: target.id, snapshotDate: snap } },
        create: {
          publishTargetId: target.id,
          organizationId,
          businessBrainId,
          snapshotDate: snap,
          impressions: enriched.impressions ?? null,
          reach: enriched.reach ?? null,
          views: enriched.views ?? null,
          likes: enriched.likes ?? null,
          comments: enriched.comments ?? null,
          shares: enriched.shares ?? null,
          saves: enriched.saves ?? null,
          clicks: enriched.clicks ?? null,
          profileVisits: enriched.profileVisits ?? null,
          videoViews: enriched.videoViews ?? null,
          watchTimeSeconds: enriched.watchTimeSeconds ?? null,
          followerGains: enriched.followerGains ?? null,
          attributedLeads: enriched.attributedLeads ?? null,
          attributedConversions: enriched.attributedConversions ?? null,
          engagementRate: enriched.engagementRate ?? null,
          ctr: enriched.ctr ?? null,
          videoViewRate: enriched.videoViewRate ?? null,
          raw: raw as Prisma.InputJsonValue,
        },
        update: {
          impressions: enriched.impressions ?? null,
          reach: enriched.reach ?? null,
          views: enriched.views ?? null,
          likes: enriched.likes ?? null,
          comments: enriched.comments ?? null,
          shares: enriched.shares ?? null,
          saves: enriched.saves ?? null,
          clicks: enriched.clicks ?? null,
          profileVisits: enriched.profileVisits ?? null,
          videoViews: enriched.videoViews ?? null,
          watchTimeSeconds: enriched.watchTimeSeconds ?? null,
          followerGains: enriched.followerGains ?? null,
          attributedLeads: enriched.attributedLeads ?? null,
          attributedConversions: enriched.attributedConversions ?? null,
          engagementRate: enriched.engagementRate ?? null,
          ctr: enriched.ctr ?? null,
          videoViewRate: enriched.videoViewRate ?? null,
          raw: raw as Prisma.InputJsonValue,
        },
      }),
      prisma.publishTarget.update({
        where: { id: target.id },
        data: { analyticsFetchedAt: now },
      }),
    ]);

    console.log(`[analytics] ${target.id} (${platform}) snapshotted at ${snap.toISOString()}`);
  }
}

function normalizeForPlatform(
  platform: string,
  raw: Record<string, unknown>,
): PostAnalyticsSnapshot {
  switch (platform) {
    case "FACEBOOK":
      return normalizeFacebookInsights(raw);
    case "INSTAGRAM":
      return normalizeInstagramInsights(raw);
    case "LINKEDIN":
      return normalizeLinkedInMetrics(raw);
    case "TIKTOK":
      return normalizeTikTokInsights();
    default:
      return {};
  }
}
