// ─── Marketing Plan maintenance jobs ───────────────────────────────────────
// Nightly: funnel rollup (raw events → FunnelFact) → assumption check
// (validate plan dependencies, auto-recommend on breakage) → calibration
// (learn empirical accuracy per agent + task type).

import { Queue, Worker } from "bullmq";
import type IORedis from "ioredis";
import { prisma } from "@ai-marketing-os/db";
import { evaluateAssumption } from "@ai-marketing-os/domain";

export const PLAN_QUEUE_NAME = "plan-maintenance";

export interface PlanJobData {
  organizationId?: string;
}

export function createPlanJobsWorker(connection: IORedis): Worker {
  const worker = new Worker(
    PLAN_QUEUE_NAME,
    async (job) => {
      if (job.name === "funnel-rollup") await handleFunnelRollup(job.data as PlanJobData);
      else if (job.name === "assumption-check") await handleAssumptionCheck(job.data as PlanJobData);
      else if (job.name === "calibration") await handleCalibration(job.data as PlanJobData);
    },
    { connection, lockDuration: 300_000 },
  );
  return worker;
}

export async function ensurePlanJobs(connection: IORedis): Promise<void> {
  const queue = new Queue(PLAN_QUEUE_NAME, {
    connection,
    defaultJobOptions: { removeOnComplete: true, removeOnFail: 200 },
  });
  await queue.upsertJobScheduler("plan-funnel-rollup", { every: 24 * 60 * 60 * 1000 }, { name: "funnel-rollup", data: {} }).catch(() => {});
  await queue.upsertJobScheduler("plan-assumption-check", { every: 24 * 60 * 60 * 1000 }, { name: "assumption-check", data: {} }).catch(() => {});
  await queue.upsertJobScheduler("plan-calibration", { every: 7 * 24 * 60 * 60 * 1000 }, { name: "calibration", data: {} }).catch(() => {});
  await queue.close().catch(() => {});
}

async function orgIds(filter?: string): Promise<string[]> {
  if (filter) return [filter];
  const orgs = await prisma.organization.findMany({ select: { id: true } });
  return orgs.map((o) => o.id);
}

function dayKey(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

// One row per org per day per stage. Rolls the last 2 days (idempotent upsert).
async function handleFunnelRollup(data: PlanJobData): Promise<void> {
  for (const organizationId of await orgIds(data.organizationId)) {
    for (let back = 0; back < 2; back++) {
      const day = dayKey(new Date(Date.now() - back * 86400000));
      const next = new Date(day.getTime() + 86400000);
      try {
        const [ad, leads, mqls, customers] = await Promise.all([
          prisma.adCampaignDaily.aggregate({
            where: { organizationId, forDate: { gte: day, lt: next } },
            _sum: { impressions: true, clicks: true },
          }),
          prisma.lead.count({ where: { organizationId, createdAt: { gte: day, lt: next } } }),
          prisma.lead.count({
            where: { organizationId, createdAt: { gte: day, lt: next }, OR: [{ status: "QUALIFIED" }, { score: "HOT" }] },
          }),
          prisma.customer.count({ where: { organizationId, createdAt: { gte: day, lt: next } } }),
        ]);
        const rows = [
          { stage: "IMPRESSIONS" as const, value: Math.round(ad._sum.impressions ?? 0), sourceDomain: "ads" },
          { stage: "CLICKS" as const, value: Math.round(ad._sum.clicks ?? 0), sourceDomain: "ads" },
          { stage: "LEADS" as const, value: leads, sourceDomain: "crm" },
          { stage: "MQLS" as const, value: mqls, sourceDomain: "crm" },
          { stage: "CUSTOMERS" as const, value: customers, sourceDomain: "crm" },
        ];
        for (const r of rows) {
          await prisma.funnelFact.upsert({
            where: { organizationId_date_stage: { organizationId, date: day, stage: r.stage } },
            create: { organizationId, date: day, stage: r.stage, value: r.value, sourceDomain: r.sourceDomain, confidence: "high" },
            update: { value: r.value },
          });
        }
      } catch (err) {
        console.error(`[plan-maintenance] funnel rollup failed for ${organizationId}:`, (err as Error).message);
      }
    }
  }
}

async function currentValueFor(key: string, organizationId: string): Promise<number | null> {
  const since = new Date(Date.now() - 30 * 86400000);
  if (key === "ctr-stable") {
    const ad = await prisma.adCampaignDaily.aggregate({
      where: { organizationId, forDate: { gte: since } },
      _sum: { impressions: true, clicks: true },
    });
    const imp = ad._sum.impressions ?? 0;
    return imp > 0 ? (ad._sum.clicks ?? 0) / imp : null;
  }
  if (key === "lead-cvr") {
    const [ad, leads] = await Promise.all([
      prisma.adCampaignDaily.aggregate({ where: { organizationId, forDate: { gte: since } }, _sum: { clicks: true } }),
      prisma.lead.count({ where: { organizationId, createdAt: { gte: since } } }),
    ]);
    const clicks = ad._sum.clicks ?? 0;
    return clicks > 0 ? leads / clicks : null;
  }
  if (key === "aov") {
    const [rev, customers] = await Promise.all([
      prisma.revenue.aggregate({ where: { organizationId, createdAt: { gte: since } }, _sum: { amount: true } }),
      prisma.customer.count({ where: { organizationId, createdAt: { gte: since } } }),
    ]);
    return customers > 0 ? (rev._sum.amount ?? 0) / customers : null;
  }
  if (key === "cac-payback") {
    const [ad, customers] = await Promise.all([
      prisma.adCampaignDaily.aggregate({ where: { organizationId, forDate: { gte: since } }, _sum: { spend: true } }),
      prisma.customer.count({ where: { organizationId, createdAt: { gte: since } } }),
    ]);
    return customers > 0 ? (ad._sum.spend ?? 0) / customers : null;
  }
  return null;
}

async function handleAssumptionCheck(data: PlanJobData): Promise<void> {
  const orgFilter = data.organizationId ? { organizationId: data.organizationId } : {};
  const open = await prisma.planAssumption.findMany({
    where: { ...orgFilter, state: { in: ["HOLDING", "AT_RISK"] } },
  });
  for (const a of open) {
    try {
      const current = await currentValueFor(a.key, a.organizationId);
      const next = evaluateAssumption(current, a.minValue, a.maxValue);
      await prisma.planAssumption.update({
        where: { id: a.id },
        data: {
          currentValue: current,
          lastCheckedAt: new Date(),
          state: next,
          ...(next === "BROKEN" ? { brokenAt: new Date(), brokenValue: current } : {}),
        },
      });
      if (next === "BROKEN" && a.state !== "BROKEN" && a.strategyId) {
        await prisma.recommendation.create({
          data: {
            organizationId: a.organizationId,
            businessBrainId: a.businessBrainId,
            priority: "HIGH",
            category: "PROCESS",
            title: `${a.label} no longer holds`,
            detail: `Assumption "${a.label}" moved outside its tolerance band. ${a.impactIfBroken ?? ""} Recommend regenerating the plan with updated assumptions.`,
            action: "REVIEW",
            actionLabel: "Regenerate plan",
            href: "/strategy",
            source: "ANALYSIS",
            status: "OPEN",
            tier: "draft",
            epistemic: "known",
            confidence: 0.95,
            strategyId: a.strategyId,
            evidenceIds: a.evidenceIds,
            createdByAgent: "AssumptionMonitor",
          },
        }).catch(() => {});
      }
    } catch (err) {
      console.error(`[plan-maintenance] assumption check failed for ${a.id}:`, (err as Error).message);
    }
  }
}

async function handleCalibration(data: PlanJobData): Promise<void> {
  const orgFilter = data.organizationId ? { organizationId: data.organizationId } : {};
  const done = await prisma.recommendation.findMany({
    where: { ...orgFilter, status: "DONE", confidence: { not: null } },
    select: { organizationId: true, createdByAgent: true, category: true, confidence: true, outcome: true },
    orderBy: { updatedAt: "desc" },
    take: 2000,
  });
  const groups = new Map<string, { org: string; agent: string; task: string; pred: number[]; out: number[] }>();
  for (const r of done) {
    const agent = r.createdByAgent ?? "StrategyAgent";
    const key = `${r.organizationId}|${agent}|${r.category}`;
    let g = groups.get(key);
    if (!g) {
      g = { org: r.organizationId, agent, task: r.category, pred: [], out: [] };
      groups.set(key, g);
    }
    g.pred.push(r.confidence ?? 0.5);
    g.out.push(r.outcome === "positive" ? 1 : r.outcome === "negative" ? 0 : 0.5);
  }
  for (const g of groups.values()) {
    if (g.pred.length < 5) continue;
    const expected = g.pred.reduce((a, b) => a + b, 0) / g.pred.length;
    const actual = g.out.reduce((a, b) => a + b, 0) / g.out.length;
    const factor = expected > 0 ? Math.max(0.5, Math.min(1.5, actual / expected)) : 1.0;
    await prisma.agentCalibration.upsert({
      where: { organizationId_agentName_taskType: { organizationId: g.org, agentName: g.agent, taskType: g.task } },
      create: {
        organizationId: g.org,
        agentName: g.agent,
        taskType: g.task,
        windowSize: g.pred.length,
        correctCount: Math.round(actual * g.pred.length),
        totalCount: g.pred.length,
        calibrationFactor: factor,
      },
      update: {
        windowSize: g.pred.length,
        correctCount: Math.round(actual * g.pred.length),
        totalCount: g.pred.length,
        calibrationFactor: factor,
        lastUpdatedAt: new Date(),
      },
    }).catch(() => {});
  }
}
