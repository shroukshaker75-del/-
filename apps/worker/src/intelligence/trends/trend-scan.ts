import { Queue, Worker } from "bullmq";
import type IORedis from "ioredis";
import { prisma, Prisma } from "@ai-marketing-os/db";
import { GeminiGateway, getLLMGateway, hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import {
  detectEngagementSpikes,
  detectRisingSegments,
  TrendInsightBatchSchema,
  type SocialPlatform,
  type TrendCategory,
  type TrendDataPoint,
  type TrendItem,
} from "@ai-marketing-os/domain";
import { getAdapterForPlatform } from "../../publishing/platforms/registry";
import { createConnection, errorMessage, fallbackBrainId, lastStructuredUsage, llmModelLabel, recordUsage } from "../../publishing/shared";
import { onTrendsScanCompleted } from "../../automations/events";

// ─── Feature 29: Trend Intelligence ──────────────────────────────────────────
// Every 12h: read the last 14 days of PostAnalytics for each org with data,
// split into current/prior 7-day windows, detect content-type rises and
// single-post engagement spikes, upsert ACTIVE Trend rows, expire rows past
// their TTL, and enqueue AI summarization for any ACTIVE trend that lacks an
// insight. Adapter native trending (getTrendingTopics) is scanned from the
// org's linked social accounts.

export const TRENDS_QUEUE_NAME = "trends";

export interface TrendScanJobData {
  organizationId?: string;
}

interface TrendSummarizeJobData {
  organizationId: string;
  /** Back-compat: single-trend path (in-flight jobs enqueued before batching). */
  signal?: string;
  category?: string;
}

const TREND_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export function createTrendsWorker(connection: IORedis): Worker {
  const worker = new Worker(
    TRENDS_QUEUE_NAME,
    async (job) => {
      if (job.name === "scan") {
        await handleTrendScan(job.data as TrendScanJobData);
        await handleTrendDiscovery(job.data as TrendScanJobData);
      } else if (job.name === "summarize") {
        await handleTrendSummarize(job.data as TrendSummarizeJobData);
      }
    },
    { connection, lockDuration: 300_000 },
  );
  return worker;
}

export async function ensureTrendScanJob(connection: IORedis): Promise<void> {
  const queue = new Queue(TRENDS_QUEUE_NAME, {
    connection,
    defaultJobOptions: { removeOnComplete: true, removeOnFail: 200 },
  });
  await queue.upsertJobScheduler("trend-scan-bi-daily", { every: 12 * 60 * 60 * 1000 }, {
    name: "scan",
    data: {},
  }).catch(() => {});
  await queue.close().catch(() => {});
}

async function handleTrendScan(data: TrendScanJobData): Promise<void> {
  const orgFilter = data.organizationId ? { organizationId: data.organizationId } : {};

  // 1. Expire stale rows first (computed on scan, not read).
  await prisma.trend.updateMany({
    where: { status: "ACTIVE", expiresAt: { lte: new Date() } },
    data: { status: "EXPIRED" },
  });

  // 2. Find orgs that actually have analytics data.
  const orgIdsWithData = await prisma.postAnalytics.groupBy({
    by: ["organizationId"],
    where: { ...orgFilter },
    _count: true,
  });

  const orgs = orgIdsWithData.map((row) => row.organizationId);
  if (orgs.length === 0) {
    if (!data.organizationId) console.log("[trends] no org with analytics data — skipping scan");
    return;
  }

  const queue = new Queue(TRENDS_QUEUE_NAME, { connection: createConnection() });

  for (const organizationId of orgs) {
    // 3. Pull the scan window of analytics for this org (same brain for all rows).
    const windowStart = new Date(Date.now() - TREND_WINDOW_MS * 2);
    const rows = await prisma.postAnalytics.findMany({
      where: { organizationId, snapshotDate: { gte: windowStart } },
      include: {
        publishTarget: {
          include: {
            contentAsset: { select: { type: true, hook: true } },
            socialAccount: { select: { platform: true } },
          },
        },
      },
      orderBy: { snapshotDate: "asc" },
      take: 2000,
    });

    if (rows.length === 0) continue;

    const brainId = rows[0].businessBrainId ?? (await fallbackBrainId(organizationId));
    if (!brainId) continue;

    const nowMs = Date.now();
    const currentCut = nowMs - TREND_WINDOW_MS;
    const points: TrendDataPoint[] = rows.map((row) => ({
      publishTargetId: row.publishTargetId,
      platform: row.publishTarget?.socialAccount?.platform ?? "UNKNOWN",
      contentAssetType: row.publishTarget?.contentAsset?.type ?? undefined,
      impressions: row.impressions ?? 0,
      likes: row.likes ?? 0,
      comments: row.comments ?? 0,
      shares: row.shares ?? 0,
      clicks: row.clicks ?? 0,
      engagementRate: row.engagementRate ?? undefined,
      snapshotDate: row.snapshotDate.toISOString(),
    }));

    const currentWindow = points.filter((p) => new Date(p.snapshotDate).getTime() >= currentCut);
    const priorWindow = points.filter((p) => new Date(p.snapshotDate).getTime() < currentCut);

    const trends: TrendItem[] = [
      ...detectEngagementSpikes(points),
      ...detectRisingSegments(currentWindow, priorWindow, { orgId: organizationId, brainId }),
    ];

    if (trends.length === 0) continue;

    for (const trend of trends) {
      const expiresAt = trend.expiresAt.toISOString();
      const existing = await prisma.trend.findFirst({
        where: { organizationId, signal: trend.signal, category: trend.category, status: "ACTIVE" },
      });

      if (existing) {
        // Refresh the existing row with the newer momentum measurement.
        await prisma.trend.update({
          where: { id: existing.id },
          data: {
            momentumScore: trend.momentumScore,
            volumeDelta: trend.volumeDelta ?? existing.volumeDelta,
            expiresAt: new Date(expiresAt),
            sourcePostCount: trend.sourcePostCount ?? existing.sourcePostCount,
            updatedAt: new Date(),
          },
        });
      } else {
        await prisma.trend.create({
          data: {
            organizationId,
            businessBrainId: brainId,
            platform: trend.platform as SocialPlatform,
            category: trend.category,
            signal: trend.signal,
            momentumScore: trend.momentumScore,
            volumeDelta: trend.volumeDelta ?? null,
            samplePostIds: trend.samplePostIds as Prisma.InputJsonValue,
            sourcePostCount: trend.sourcePostCount ?? null,
            expiresAt: new Date(expiresAt),
            status: "ACTIVE",
          },
        });
      }
    }

    // One batched summarization job per org (was one per trend). The handler
    // below only pays LLM tokens for trends that still lack an insight.
    await queue.add(
      "summarize",
      { organizationId },
      { attempts: 2, backoff: { type: "exponential", delay: 15_000 }, removeOnComplete: 50, removeOnFail: 100 },
    );
  }

  console.log(`[trends] scan complete for ${orgs.length} org(s)`);
  await queue.close().catch(() => {});

  // Fire automation triggers for each org
  for (const organizationId of orgs) {
    const brain = await prisma.businessBrain.findUnique({
      where: { organizationId },
      select: { id: true },
    });
    if (!brain) continue;
    await onTrendsScanCompleted({
      organizationId,
      businessBrainId: brain.id,
      trendsScanId: `scan-${Date.now()}`,
      trendCount: 0,
    }).catch((e) => console.warn("[trends] automation trigger failed:", e));
  }
}

async function handleTrendSummarize(data: TrendSummarizeJobData): Promise<void> {
  const { organizationId, signal, category } = data;
  if (!hasLLMProviderConfigured()) return; // best-effort

  // Batched path (default): every ACTIVE trend without an insight in ONE call.
  // Back-compat: in-flight jobs still carry signal/category → single-trend path.
  const singleMode = Boolean(signal && category);
  const where: Prisma.TrendWhereInput = singleMode
    ? { organizationId, signal, category: category as TrendCategory, status: "ACTIVE" }
    : { organizationId, aiInsight: { equals: Prisma.DbNull }, status: "ACTIVE" };

  const pending = await prisma.trend.findMany({
    where,
    orderBy: { momentumScore: "desc" },
    take: 30,
  });
  if (pending.length === 0) return;

  const started = Date.now();
  // Declared outside the try so the failure row reports what the rejected call
  // cost. A schema-validation failure on the batch path spends the full prompt
  // and a full completion before it throws, and those are exactly the rows that
  // reveal an oversized output cap.
  let usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  try {
    const gateway = getLLMGateway() as GeminiGateway;
    let updated = 0;
    // Usage is tracked per branch because the two paths report it differently:
    // the single-trend path is plain text (usage rides on the response), the
    // batch path is structured (usage is only left on the gateway). Defaulting
    // to zeros and forgetting one path is how these rows read as free forever.

    if (singleMode) {
      const trend = pending[0];
      const response = await gateway.generateText(
        `You are a marketing analyst. A ${trend.category.toLowerCase()} trend "${trend.signal}" was detected ` +
          `in an organization's social analytics with momentum score ${trend.momentumScore.toFixed(1)}/100. ` +
          `Write one concise, tactical insight (2 sentences max): what this means and one specific action to ` +
          `capitalize on it. No preamble.`,
        { temperature: 0.4, maxTokens: 160 },
      );
      usage = {
        promptTokens: response.usage?.promptTokens ?? 0,
        completionTokens: response.usage?.completionTokens ?? 0,
        totalTokens: response.usage?.totalTokens ?? 0,
      };
      await prisma.trend.update({
        where: { id: trend.id },
        data: { aiInsight: { text: response.text.trim() } as Prisma.InputJsonValue },
      });
      updated = 1;
    } else {
      const prompt =
        `You are a marketing analyst for an organization. Below are detected social trends. ` +
        `For EACH one write one concise, tactical insight (2 sentences max): what it means and one ` +
        `specific action to capitalize on it. No preamble. Reply STRICT JSON: an array of ` +
        `{ "signal": <exact signal string>, "insight": <string> } — one entry per trend, ` +
        `"signal" copied EXACTLY from the list.\n\n` +
        pending
          .map(
            (t, i) => `${i + 1}. ${t.signal} (category: ${t.category}, momentum ${t.momentumScore.toFixed(1)}/100)`,
          )
          .join("\n");

      const insights = (await gateway.generateStructuredOutput(prompt, TrendInsightBatchSchema)) as {
        signal: string;
        insight: string;
      }[];
      usage = lastStructuredUsage(gateway);
      for (const entry of insights) {
        const stamped = await prisma.trend.updateMany({
          where: { organizationId, signal: entry.signal, status: "ACTIVE", aiInsight: { equals: Prisma.DbNull } },
          data: { aiInsight: { text: entry.insight } as Prisma.InputJsonValue },
        });
        updated += stamped.count;
      }
    }

    recordUsage(organizationId, {
      feature: "trends-summarize",
      step: "summarize",
      model: llmModelLabel(),
      grounded: false,
      ...usage,
      durationMs: Date.now() - started,
      success: true,
    });
    if (updated > 0) console.log(`[trends] summarized ${updated} trend(s) for org ${organizationId} in 1 call`);
  } catch (error) {
    recordUsage(organizationId, {
      feature: "trends-summarize",
      step: "summarize",
      model: llmModelLabel(),
      grounded: false,
      ...usage,
      durationMs: Date.now() - started,
      success: false,
    });
    console.warn(`[trends] summarization failed for org ${organizationId}: ${errorMessage(error)}`);
  }
}

async function handleTrendDiscovery(data: TrendScanJobData): Promise<void> {
  const orgFilter = data.organizationId ? { organizationId: data.organizationId } : {};
  const accounts = await prisma.socialAccount.findMany({
    where: { ...orgFilter, status: "ACTIVE", token: { not: null, notIn: [""] } },
    include: { organization: { select: { id: true, businessBrain: { select: { id: true } } } } },
    take: 50,
  });

  const completed = new Set<string>();
  for (const account of accounts) {
    if (completed.has(account.organizationId)) continue;
    const adapter = getAdapterForPlatform(account.platform);
    if (!adapter.getTrendingTopics) continue;

    let topics = null;
    try {
      topics = await adapter.getTrendingTopics({
        platform: account.platform,
        accountId: account.accountId,
        accessToken: account.token,
      });
    } catch (error) {
      console.warn(`[trends] discovery failed for ${account.platform}: ${errorMessage(error)}`);
      continue;
    }
    if (!topics || topics.length === 0) continue;

    const brainId = account.organization.businessBrain?.id ?? (await fallbackBrainId(account.organizationId));
    if (!brainId) continue;

    for (const topic of topics) {
      const existing = await prisma.trend.findFirst({
        where: {
          organizationId: account.organizationId,
          signal: topic.signal,
          category: "HASHTAG_WAVE",
          status: "ACTIVE",
        },
      });
      if (existing) continue;

      await prisma.trend.create({
        data: {
          organizationId: account.organizationId,
          businessBrainId: brainId,
          platform: account.platform,
          category: "HASHTAG_WAVE",
          signal: topic.signal,
          momentumScore: Math.min(100, (topic.volume ?? 50) / 10),
          volumeDelta: null,
          sourcePostCount: topic.volume ?? null,
          expiresAt: new Date(Date.now() + TREND_WINDOW_MS),
          status: "ACTIVE",
        },
      });
    }
    completed.add(account.organizationId);
  }
}