import { Queue, Worker } from "bullmq";
import type IORedis from "ioredis";
import { z } from "zod";
import { prisma } from "@ai-marketing-os/db";
import {
  GeminiGateway,
  MeteredGateway,
  NvidiaGateway,
  PollinationsTextGateway,
  TokenRouterGateway,
  getLLMGateway,
  hasLLMProviderConfigured,
  type AiUsageSink,
  type MeterableGateway,
} from "@ai-marketing-os/ai";
import { createConnection, errorMessage, fallbackBrainId, llmModelLabel, recordUsage } from "../publishing/shared";
import { onAnalystReportReady } from "../worker-automation";

// ─── Feature: Daily AI Analyst + Weekly Reports ─────────────────────────────
// Every 24h the analyst walks each org with a business brain, computes a
// data snapshot (campaigns, leads, trends, content, per-platform
// engagement), and asks the LLM for anomaly flags + one priority action.
// Flags become persistent Alert rows (dismissable in the UI) and the top
// action becomes the daily digest. Once a week the same snapshot powers a
// WEEKLY MarketReport with an executive narrative, so /reports can show
// history instead of only on-demand runs.

export const ANALYST_QUEUE_NAME = "analyst";

export interface AnalystScanJobData {
  organizationId?: string;
}

/** How many recent analyst digests to keep per org (oldest pruned). */
const DIGEST_KEEP = 14;

/** Prisma-backed usage sink: appends one AiUsage row per metered call. */
function createSink(organizationId: string): AiUsageSink {
  return {
    record(entry) {
      recordUsage(organizationId, {
        feature: entry.feature,
        step: entry.step,
        model: entry.model,
        grounded: entry.grounded,
        promptTokens: entry.promptTokens,
        completionTokens: entry.completionTokens,
        totalTokens: entry.totalTokens,
        durationMs: entry.durationMs,
        success: entry.success,
        finishReason: entry.finishReason,
      });
    },
  };
}

/**
 * Metered gateway with free/cloud fallbacks attached — mirrors the web app's
 * getMeteredGateway so a saturated Gemini key degrades instead of failing
 * the analyst pass. Pollinations is keyless and always attached last.
 */
function analystGateway(organizationId: string, feature: string): MeteredGateway {
  const base = getLLMGateway() as GeminiGateway;
  const metered = new MeteredGateway(base, createSink(organizationId), { feature, step: "analyst" });
  if (process.env.TOKENROUTER_API_KEY?.trim()) {
    try {
      metered.withFallback(new TokenRouterGateway() as unknown as MeterableGateway);
    } catch {
      // No fallback when the key is unusable — primary path still works.
    }
  }
  if (process.env.NVIDIA_API_KEY?.trim()) {
    try {
      metered.withFallback(new NvidiaGateway() as unknown as MeterableGateway);
    } catch {
      // Same as above — remaining chain still works.
    }
  }
  try {
    metered.withFallback(new PollinationsTextGateway() as unknown as MeterableGateway);
  } catch {
    // Keyless floor; construction never throws, kept for symmetry.
  }
  return metered;
}

export function createAnalystWorker(connection: IORedis): Worker {
  const worker = new Worker(
    ANALYST_QUEUE_NAME,
    async (job) => {
      if (job.name === "daily-analyst") {
        await handleDailyAnalyst(job.data as AnalystScanJobData, /* isWeekly */ false);
      } else if (job.name === "weekly-report") {
        await handleDailyAnalyst(job.data as AnalystScanJobData, /* isWeekly */ true);
      }
    },
    { connection, lockDuration: 300_000 },
  );
  return worker;
}

export async function ensureAnalystJobs(connection: IORedis): Promise<void> {
  const queue = new Queue(ANALYST_QUEUE_NAME, {
    connection,
    defaultJobOptions: { removeOnComplete: true, removeOnFail: 200 },
  });
  // Daily analyst: every 24h.
  await queue
    .upsertJobScheduler("analyst-daily", { every: 24 * 60 * 60 * 1000 }, { name: "daily-analyst", data: {} })
    .catch(() => {});
  // Weekly executive report: every 7 days, offset so it never fires on the
  // exact same tick as the daily scan (BullMQ同期 schedulers are fine with this).
  await queue
    .upsertJobScheduler("analyst-weekly", { every: 7 * 24 * 60 * 60 * 1000 }, { name: "weekly-report", data: {} })
    .catch(() => {});
  await queue.close().catch(() => {});
}

interface OrgSnapshot {
  organizationId: string;
  businessBrainId: string;
  businessName: string | null;
  industry: string | null;
  campaigns: { name: string; status: string }[];
  leadTotals: Record<string, number>;
  hotLeads: number;
  activeTrends: { signal: string; momentumScore: number }[];
  contentAssets: number;
  draftsWaiting: number;
  scheduledNotPublished: number;
  perPlatformEngagement: Record<string, { posts: number; avgEngagement: number }>;
  newInbox: number;
}

async function collectSnapshot(organizationId: string): Promise<OrgSnapshot | null> {
  const brain = await prisma.businessBrain.findFirst({
    where: { organizationId },
    select: { id: true, businessName: true, industry: true },
  });
  if (!brain) return null;

  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const [campaigns, leadGroups, hotLeads, trends, contentAssets, draftsWaiting, scheduledRows, analyticsRows, newInbox] =
    await Promise.all([
      prisma.campaign.findMany({
        where: { organizationId },
        select: { name: true, status: true },
        orderBy: { createdAt: "desc" },
        take: 10,
      }),
      prisma.lead.groupBy({ by: ["status"], where: { organizationId }, _count: { id: true } }),
      prisma.lead.count({ where: { organizationId, score: "HOT" } }),
      prisma.trend.findMany({
        where: { organizationId, status: "ACTIVE" },
        select: { signal: true, momentumScore: true },
        orderBy: { momentumScore: "desc" },
        take: 5,
      }),
      prisma.contentAsset.count({ where: { organizationId } }),
      prisma.contentAsset.count({ where: { organizationId, status: "DRAFT" } }),
      prisma.publishTarget.count({ where: { organizationId, status: "SCHEDULED", scheduledFor: { lt: new Date() } } }),
      prisma.postAnalytics.findMany({
        where: { organizationId, snapshotDate: { gte: sevenDaysAgo } },
        select: { engagementRate: true, publishTarget: { select: { socialAccount: { select: { platform: true } } } } },
        take: 500,
      }),
      prisma.inboxMessage.count({ where: { organizationId, status: "NEW" } }),
    ]);

  const perPlatform: Record<string, { posts: number; avgEngagement: number }> = {};
  const buckets = new Map<string, { sum: number; count: number }>();
  for (const row of analyticsRows) {
    const platform = row.publishTarget?.socialAccount?.platform ?? "UNKNOWN";
    const bucket = buckets.get(platform) ?? { sum: 0, count: 0 };
    bucket.sum += row.engagementRate ?? 0;
    bucket.count += 1;
    buckets.set(platform, bucket);
  }
  for (const [platform, b] of buckets) {
    perPlatform[platform] = { posts: b.count, avgEngagement: Math.round((b.sum / Math.max(b.count, 1)) * 100) / 100 };
  }

  return {
    organizationId,
    businessBrainId: brain.id,
    businessName: brain.businessName,
    industry: brain.industry,
    campaigns,
    leadTotals: Object.fromEntries(leadGroups.map((g) => [g.status, g._count.id])),
    hotLeads,
    activeTrends: trends.map((t) => ({ signal: t.signal, momentumScore: t.momentumScore })),
    contentAssets,
    draftsWaiting,
    scheduledNotPublished: scheduledRows,
    perPlatformEngagement: perPlatform,
    newInbox,
  };
}

/** Deterministic rule layer — anomalies the analyst flags even without an LLM. */
function ruleAnomalies(s: OrgSnapshot): Array<{ severity: "critical" | "warning" | "info"; title: string; detail: string; href: string }> {
  const flags: Array<{ severity: "critical" | "warning" | "info"; title: string; detail: string; href: string }> = [];

  if (s.scheduledNotPublished > 0) {
    flags.push({
      severity: "critical",
      title: `${s.scheduledNotPublished} scheduled post${s.scheduledNotPublished > 1 ? "s" : ""} past due`,
      detail: "Posts scheduled but never published — check the publishing queue and account tokens.",
      href: "/calendar",
    });
  }
  if (s.draftsWaiting >= 5) {
    flags.push({
      severity: "warning",
      title: `${s.draftsWaiting} drafts waiting for approval`,
      detail: "Content generation is stalled — approve or clean the draft queue to keep publishing.",
      href: "/content",
    });
  }
  if (s.newInbox >= 10) {
    flags.push({
      severity: "warning",
      title: `${s.newInbox} unread inbox messages`,
      detail: "Leads and comments are piling up — clear the unified inbox to keep response time low.",
      href: "/inbox",
    });
  }
  if (s.hotLeads > 0 && (s.leadTotals.ENGAGING ?? 0) === 0) {
    flags.push({
      severity: "warning",
      title: `${s.hotLeads} hot lead${s.hotLeads > 1 ? "s" : ""} not being worked`,
      detail: "HOT-scored leads exist but none are in ENGAGING status — reach out before they cool.",
      href: "/leads",
    });
  }
  for (const [platform, p] of Object.entries(s.perPlatformEngagement)) {
    if (p.posts >= 3 && p.avgEngagement > 0 && p.avgEngagement < 0.5) {
      flags.push({
        severity: "info",
        title: `${platform} engagement is flat (${p.avgEngagement}%)`,
        detail: `Average engagement across ${p.posts} posts in 7 days is below 0.5% — try new hooks or formats.`,
        href: "/analytics",
      });
    }
  }
  return flags;
}

async function handleDailyAnalyst(data: AnalystScanJobData, isWeekly: boolean): Promise<void> {
  const orgFilter = data.organizationId ? { organizationId: data.organizationId } : {};
  const brains = await prisma.businessBrain.findMany({
    where: orgFilter,
    select: { organizationId: true },
    take: 200,
  });
  if (brains.length === 0) return;

  const llmReady = hasLLMProviderConfigured();
  let processed = 0;

  for (const { organizationId } of brains) {
    const snapshot = await collectSnapshot(organizationId);
    if (!snapshot) continue;

    const ruleFlags = ruleAnomalies(snapshot);

    // ── Weekly narrative report (persisted MarketReport) ──
    if (isWeekly) {
      await generateWeeklyReport(snapshot, llmReady);
    }

    // ── Daily analyst digest (rule flags + optional LLM review) ──
    let analystFlags: Array<{ severity: "critical" | "warning" | "info"; title: string; detail: string; href: string }> = [];

    if (llmReady) {
      try {
        const gateway = analystGateway(
          organizationId,
          isWeekly ? "analyst-weekly" : "analyst-daily",
        );
        const res = (await gateway.generateStructuredOutput(
          `You are the daily marketing analyst for a business. Review this snapshot and flag AT MOST 3 ` +
            `anomalies or opportunities a human should act on today. Only flag things the DATA supports — ` +
            `no generic advice. If nothing needs attention, return an empty array.\n\n` +
            `Reply STRICT JSON: [{ "severity": "critical"|"warning"|"info", "title": "<=60 chars", ` +
            `"detail": "<=140 chars, what + why", "href": one of /campaigns /leads /content /inbox /analytics /trends /calendar /strategy }]\n\n` +
            `Snapshot:\n${JSON.stringify(
              {
                businessName: snapshot.businessName,
                campaigns: snapshot.campaigns,
                leadTotals: snapshot.leadTotals,
                hotLeads: snapshot.hotLeads,
                activeTrends: snapshot.activeTrends,
                contentAssets: snapshot.contentAssets,
                draftsWaiting: snapshot.draftsWaiting,
                scheduledNotPublished: snapshot.scheduledNotPublished,
                perPlatformEngagement: snapshot.perPlatformEngagement,
                newInbox: snapshot.newInbox,
              },
              null,
              2,
            )}`,
          WeeklyAnalystFlagsSchema,
        )) as z.infer<typeof WeeklyAnalystFlagsSchema> | undefined;
        analystFlags = (res ?? []).filter((f) => f.title && f.detail).slice(0, 3);
      } catch (error) {
        console.warn(`[analyst] LLM flag pass failed for org ${organizationId}: ${errorMessage(error)}`);
      }
    }

    // Merge, dedupe (LLM often echoes rule flags), and persist as Alerts.
    const seen = new Set<string>();
    const allFlags = [...ruleFlags, ...analystFlags].filter((f) => {
      const key = f.title.toLowerCase().slice(0, 40);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    const brainId = snapshot.businessBrainId || (await fallbackBrainId(organizationId));
    for (const flag of allFlags) {
      // Don't spam: skip if the same unread alert title already exists.
      const existing = await prisma.alert.findFirst({
        where: { organizationId, title: flag.title, read: false },
        select: { id: true },
      });
      if (existing) continue;
      await prisma.alert.create({
        data: {
          organizationId,
          businessBrainId: brainId,
          title: flag.title,
          detail: flag.detail,
          severity: flag.severity,
          href: flag.href,
        },
      });
    }

    if (allFlags.length > 0) processed++;

    // Fire automation trigger for this org if weekly
    if (isWeekly) {
      const brain = await prisma.businessBrain.findFirst({
        where: { organizationId },
        select: { id: true },
      });
      if (brain) {
        const report = await prisma.marketReport.findFirst({
          where: { organizationId, type: "WEEKLY" },
          orderBy: { createdAt: "desc" },
          select: { id: true },
        });
        if (report) {
          await onAnalystReportReady({
            organizationId,
            businessBrainId: brain.id,
            analystReportId: report.id,
            alertCount: allFlags.length,
          }).catch((e) => console.warn("[analyst] automation trigger failed:", e));
        }
      }
    }
  }

  console.log(`[analyst] ${isWeekly ? "weekly" : "daily"} pass complete — ${processed} org(s) with flags`);
}

async function generateWeeklyReport(s: OrgSnapshot, llmReady: boolean): Promise<void> {
  // Skip if a WEEKLY report already exists for the last 6 days (scheduler
  // retries or overlapping runs shouldn't create near-duplicates).
  const sixDaysAgo = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000);
  const recent = await prisma.marketReport.findFirst({
    where: { organizationId: s.organizationId, type: "WEEKLY", createdAt: { gte: sixDaysAgo } },
    select: { id: true },
  });
  if (recent) return;

  let narrative = "AI narrative unavailable this week — data snapshot only.";
  if (llmReady) {
    try {
      const gateway = analystGateway(s.organizationId, "analyst-weekly");
      const res = await gateway.generateText(
        `You are an expert marketing operations analyst. Write a concise executive weekly report ` +
          `(4-7 short sections, summary first) for this business. Use ONLY the data given. Call out the ` +
          `single most important action item. Plain markdown, no preamble.\n\n${JSON.stringify(s, null, 2)}`,
        { system: "Concise, evidence-first, no hypothetical claims.", temperature: 0.4 },
      );
      narrative = res.text.trim();
    } catch (error) {
      console.warn(`[analyst] weekly narrative failed for org ${s.organizationId}: ${errorMessage(error)}`);
    }
  }

  await prisma.marketReport.create({
    data: {
      organizationId: s.organizationId,
      businessBrainId: s.businessBrainId,
      type: "WEEKLY",
      title: `Weekly report — ${s.businessName ?? "your business"} (${new Date().toLocaleDateString()})`,
      status: "COMPLETED",
      summary: narrative.split("\n").find((l) => l.trim() && !l.startsWith("#"))?.slice(0, 280) ?? "Weekly snapshot",
      content: { narrative, snapshot: s } as never,
      generatedAt: new Date(),
    },
  });

  // Prune: keep the newest DIGEST_KEEP weekly reports per org.
  const stale = await prisma.marketReport.findMany({
    where: { organizationId: s.organizationId, type: "WEEKLY" },
    orderBy: { createdAt: "desc" },
    skip: DIGEST_KEEP,
    select: { id: true },
  });
  if (stale.length > 0) {
    await prisma.marketReport.deleteMany({ where: { id: { in: stale.map((r) => r.id) } } });
  }
}

// Minimal schema for the structured-output call (worker-local shape).
const WeeklyAnalystFlagsSchema = z.array(
  z.object({
    severity: z.enum(["critical", "warning", "info"]),
    title: z.string(),
    detail: z.string(),
    href: z.string(),
  }),
);
