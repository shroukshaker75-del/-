import { Queue, Worker } from "bullmq";
import type IORedis from "ioredis";
import { prisma, Prisma } from "@ai-marketing-os/db";
import { getLLMGateway, GeminiGateway, hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import {
  BuildCompetitorAnalysisPrompt,
  CompetitorSnapshotOutputSchema,
  isBareSnapshot,
  scrapeSite,
  tidySnapshot,
  toJson,
  type CompetitorSnapshotData,
} from "@ai-marketing-os/domain";
import { errorMessage, lastStructuredUsage, llmModelLabel, recordUsage } from "../../publishing/shared";
import { onCompetitorIntelCompleted } from "../../automations/events";

// ─── Feature 30: Competitor Intelligence (worker side) ────────────────────────
// Daily (or on-demand) job: for each competitor, scrape the website (Playwright
// → fetch fallback, same infra as the marketing audit), run a lite Gemini call
// that turns the scraped content + user-supplied context into a structured
// snapshot, upsert the CompetitorSnapshot row for this competitor+date, and
// refresh the Competitor.intelSummary + lastAnalyzedAt fields.

export const COMPETITOR_INTEL_QUEUE_NAME = "competitor-intel";

export interface CompetitorIntelJobData {
  /** When set, analyze just this one competitor (manual trigger). */
  competitorId?: string;
  organizationId?: string;
}

const SCAN_DEDUPE_MS = 15 * 60 * 1000; // 15 min between identical sources per competitor

export function createCompetitorIntelWorker(connection: IORedis): Worker {
  const worker = new Worker(
    COMPETITOR_INTEL_QUEUE_NAME,
    async (job) => {
      await handleCompetitorIntel(job.data as CompetitorIntelJobData);
    },
    { connection, lockDuration: 600_000 },
  );
  return worker;
}

export async function ensureIntelScanJob(connection: IORedis): Promise<void> {
  const queue = new Queue(COMPETITOR_INTEL_QUEUE_NAME, {
    connection,
    defaultJobOptions: { removeOnComplete: true, removeOnFail: 200 },
  });
  await queue.upsertJobScheduler("competitor-intel-daily", { every: 24 * 60 * 60 * 1000 }, {
    name: "scan",
    data: {},
  }).catch(() => {});
  await queue.close().catch(() => {});
}

async function handleCompetitorIntel(data: CompetitorIntelJobData): Promise<void> {
  const single = data.competitorId ? { id: data.competitorId } : undefined;

  if (!hasLLMProviderConfigured()) {
    throw new Error("No LLM provider configured — competitor intelligence requires one.");
  }

  const competitors = await prisma.competitor.findMany({
    where: { ...single, ...(data.organizationId ? { organizationId: data.organizationId } : {}) },
    orderBy: { createdAt: "asc" },
    take: 50,
    include: { businessBrain: { select: { id: true } } },
  });

  if (competitors.length === 0) {
    if (!data.competitorId) console.log("[competitor-intel] no competitors configured — skipping scan");
    return;
  }

  // Same-day dedupe: only pay an LLM call for competitors not yet analyzed
  // today. The daily scan must not re-analyze a snapshot that already exists
  // for today's date (snapshotDate is UTC midnight, see persistSnapshot).
  const startOfToday = new Date();
  startOfToday.setUTCHours(0, 0, 0, 0);
  const todaySnapshots = await prisma.competitorSnapshot.findMany({
    where: {
      competitorId: { in: competitors.map((c) => c.id) },
      snapshotDate: startOfToday,
    },
    select: { competitorId: true },
  });
  const analyzedToday = new Set(todaySnapshots.map((s) => s.competitorId));
  const pending = competitors.filter((c) => !analyzedToday.has(c.id));

  if (pending.length === 0) {
    console.log(`[competitor-intel] all ${competitors.length} competitor(s) already analyzed today — skipping`);
    return;
  }

  const gateway = getLLMGateway() as GeminiGateway;
  gateway.setLiteModel();

  let analyzed = 0;
  for (const competitor of pending) {
    try {
      const scraped = await scrapeCompetitor(competitor);
      const snapshot = await analyzeCompetitor(competitor, gateway, scraped);

      await persistSnapshot(competitor, gateway, snapshot, scraped);

      if (snapshot.aiInsight?.text) {
        await prisma.competitor.update({
          where: { id: competitor.id },
          data: {
            intelSummary: { text: snapshot.aiInsight.text } as Prisma.InputJsonValue,
            lastAnalyzedAt: new Date(),
          },
        });
      } else {
        await prisma.competitor.update({
          where: { id: competitor.id },
          data: { lastAnalyzedAt: new Date() },
        });
      }
      analyzed++;
      console.log(`[competitor-intel] ${competitor.name} analyzed (confidence ${snapshot.confidence ?? "?"})`);
    } catch (error) {
      console.warn(`[competitor-intel] analysis failed for ${competitor.name}: ${errorMessage(error)}`);
    }
  }

  if (analyzed > 0) console.log(`[competitor-intel] scan complete — ${analyzed}/${competitors.length} competitors analyzed`);

  // Fire automation triggers for each analyzed competitor
  for (const competitor of competitors) {
    if (analyzedToday.has(competitor.id) && !pending.find(p => p.id === competitor.id)) continue;
    const brain = competitor.businessBrain;
    if (!brain) continue;
    await onCompetitorIntelCompleted({
      organizationId: competitor.organizationId,
      businessBrainId: brain.id,
      competitorIntelId: competitor.id,
      competitorId: competitor.id,
    }).catch((e) => console.warn("[competitor-intel] automation trigger failed:", e));
  }
}

// ─── Website scrape (deduped, tolerant) ───────────────────────────────────────

async function scrapeCompetitor(competitor: {
  id: string;
  name: string;
  websiteUrl: string | null;
}): Promise<{ url: string | null; text: string | null; title: string | null; productHints: string[] }> {
  if (!competitor.websiteUrl || !competitor.websiteUrl.trim()) {
    return { url: null, text: null, title: null, productHints: [] };
  }

  // Dedupe: skip re-scraping the same source within the window.
  const existing = await prisma.competitorSnapshot.findFirst({
    where: { competitorId: competitor.id, sourceUrl: competitor.websiteUrl },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  if (existing && Date.now() - existing.createdAt.getTime() < SCAN_DEDUPE_MS) {
    return { url: competitor.websiteUrl, text: null, title: null, productHints: [] };
  }

  try {
    const result = await scrapeSite(competitor.websiteUrl, { prefer: "fetch" });
    return {
      url: result.finalUrl,
      text: result.text,
      title: result.title,
      productHints: result.productNames ?? [],
    };
  } catch (error) {
    console.warn(`[competitor-intel] scrape failed for ${competitor.websiteUrl}: ${errorMessage(error)}`);
    return { url: competitor.websiteUrl, text: null, title: null, productHints: [] };
  }
}

// ─── LLM analysis ─────────────────────────────────────────────────────────────

async function analyzeCompetitor(
  competitor: {
    id: string;
    organizationId: string;
    name: string;
    websiteUrl: string | null;
    products: Prisma.JsonValue | null;
    pricing: Prisma.JsonValue | null;
    socialAccounts: Prisma.JsonValue | null;
  },
  gateway: GeminiGateway,
  scraped: { text: string | null; title: string | null; productHints: string[] },
): Promise<CompetitorSnapshotData> {
  const started = Date.now();
  const prompt = BuildCompetitorAnalysisPrompt({
    name: competitor.name,
    websiteUrl: competitor.websiteUrl,
    scrapedText: scraped.text,
    scrapedTitle: scraped.title,
    productHints: scraped.productHints,
    socialAccounts: competitor.socialAccounts as Record<string, unknown> | null,
    knownProducts: competitor.products,
    knownPricing: competitor.pricing,
  });

  try {
    const output = await gateway.generateStructuredOutput(prompt, CompetitorSnapshotOutputSchema);
    recordUsage(competitor.organizationId, {
      feature: "competitor-intel",
      step: "analyze",
      model: llmModelLabel(),
      grounded: false,
      ...lastStructuredUsage(gateway),
      durationMs: Date.now() - started,
      success: true,
    });
    const outcome = tidySnapshot(output as CompetitorSnapshotData);
    if (isBareSnapshot(outcome) && !scraped.text) {
      outcome.aiInsight = {
        text: `Unable to extract competitor intelligence for ${competitor.name} — the website could not be analyzed.`,
      };
      outcome.confidence = 0;
    }
    return outcome;
  } catch (error) {
    recordUsage(competitor.organizationId, {
      feature: "competitor-intel",
      step: "analyze",
      model: llmModelLabel(),
      grounded: false,
      ...lastStructuredUsage(gateway),
      durationMs: Date.now() - started,
      success: false,
    });
    throw error;
  }
}

// ─── Persist snapshot (upsert per competitor + date) ──────────────────────────

async function persistSnapshot(
  competitor: {
    id: string;
    organizationId: string;
    businessBrainId: string;
    websiteUrl: string | null;
  },
  gateway: GeminiGateway,
  snapshot: CompetitorSnapshotData,
  scraped: { url: string | null },
): Promise<void> {
  const data = {
    competitorId: competitor.id,
    organizationId: competitor.organizationId,
    businessBrainId: competitor.businessBrainId,
    platform: snapshot.platform ?? null,
    postingFrequency: toJson(snapshot.postingFrequency) ?? Prisma.JsonNull,
    contentTypes: toJson(snapshot.contentTypes) ?? Prisma.JsonNull,
    topPosts: toJson(snapshot.topPosts) ?? Prisma.JsonNull,
    engagement: toJson(snapshot.engagement) ?? Prisma.JsonNull,
    products: toJson(snapshot.products) ?? Prisma.JsonNull,
    pricing: toJson(snapshot.pricing) ?? Prisma.JsonNull,
    offers: toJson(snapshot.offers) ?? Prisma.JsonNull,
    messaging: toJson(snapshot.messaging) ?? Prisma.JsonNull,
    themes: toJson(snapshot.themes) ?? Prisma.JsonNull,
    aiInsight: toJson(snapshot.aiInsight) ?? Prisma.JsonNull,
    sourceUrl: competitor.websiteUrl ?? scraped.url ?? null,
    confidence: snapshot.confidence ?? null,
  };

  const snapshotDate = new Date();
  snapshotDate.setUTCHours(0, 0, 0, 0);

  await prisma.competitorSnapshot.upsert({
    where: { competitorId_snapshotDate: { competitorId: competitor.id, snapshotDate } },
    create: { ...data, snapshotDate },
    update: data,
  });
}
