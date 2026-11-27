import { prisma, Prisma } from "@ai-marketing-os/db";
import {
  buildLearningsFromAdData,
  buildLearningsFromCrmData,
  promoteLearningsToMemory,
  mapElementType,
  evolveStrategyVersion,
  formulateExperiment,
  generateRecommendations,
  applyAutopilotGate,
  checkTextAgainstRules,
  renderRulesForPrompt,
  detectCampaignAnomalies,
  scoreCreatives,
  pickWinningCreative,
  type LearningCandidate,
  type LearningFinding,
  type MemoryPromotion,
  type SourceSalesRow,
  type DraftRecommendation,
  type AnomalyFlag,
} from "@ai-marketing-os/domain";
import { collectSourceSalesRows } from "@/lib/crm-features";
import { collectCampaignEvidence } from "@/lib/ads-features";

// ─── Features 53–59: learning + intelligence orchestration (web layer) ───────
// Learnings, memory, strategy evolution, experimentation, recommendations,
// autopilot gating and marketing rules. All decision math lives in the domain
// package — this file only moves data in and out of Prisma.

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

// ─── Feature 53: learning candidates, scanned from stored ad data ────────────

export async function collectLearningCandidates(organizationId: string): Promise<LearningCandidate[]> {
  const [campaigns, creativeAgg] = await Promise.all([
    prisma.adCampaign.findMany({
      where: { organizationId },
      include: {
        creatives: { select: { id: true, format: true } },
        dailyMetrics: true,
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.adCampaignDaily.groupBy({
      by: ["adCreativeId"],
      where: { organizationId, adCreativeId: { not: null } },
      _sum: { impressions: true, clicks: true, spend: true, conversions: true, revenue: true },
    }),
  ]);

  const platformByCampaign = new Map(campaigns.map((c) => [c.id, c.platform]));
  const candidates: LearningCandidate[] = [];

  for (const c of campaigns) {
    const d = c.dailyMetrics;
    const sum = {
      impressions: d.reduce((s, x) => s + (x.impressions || 0), 0),
      clicks: d.reduce((s, x) => s + (x.clicks || 0), 0),
      spend: d.reduce((s, x) => s + (x.spend || 0), 0),
      conversions: d.reduce((s, x) => s + (x.conversions || 0), 0),
      revenue: d.reduce((s, x) => s + (x.revenue || 0), 0),
    };
    if (sum.impressions <= 0) continue;
    candidates.push({
      platform: c.platform,
      contentTopic: c.objective ?? null,
      ctr: sum.clicks > 0 ? (sum.clicks / sum.impressions) * 100 : 0,
      cpa: sum.conversions > 0 ? sum.spend / sum.conversions : null,
      roas: sum.spend > 0 ? sum.revenue / sum.spend : null,
      data: { campaigns: 1, creatives: c.creatives.length, ...sum },
    });
  }

  // Per-creative candidates so the FORMAT dimension (IMAGE/VIDEO/CAROUSEL)
  // becomes a contentTopic the learning engine can compare.
  const creativeIds = creativeAgg.map((g) => (g.adCreativeId ?? "") as string).filter(Boolean);
  if (creativeIds.length > 0) {
    const creatives = await prisma.adCreative.findMany({
      where: { id: { in: creativeIds }, organizationId },
      select: { id: true, format: true, adCampaignId: true },
    });
    const byId = new Map(creatives.map((cr) => [cr.id, cr]));
    for (const g of creativeAgg) {
      const cr = byId.get(g.adCreativeId ?? "");
      if (!cr) continue;
      const sum = {
        impressions: g._sum.impressions ?? 0,
        clicks: g._sum.clicks ?? 0,
        spend: g._sum.spend ?? 0,
        conversions: g._sum.conversions ?? 0,
        revenue: g._sum.revenue ?? 0,
      };
      if (sum.impressions <= 0) continue;
      candidates.push({
        platform: platformByCampaign.get(cr.adCampaignId ?? "") ?? null,
        contentTopic: cr.format,
        ctr: sum.clicks > 0 ? (sum.clicks / sum.impressions) * 100 : 0,
        cpa: sum.conversions > 0 ? sum.spend / sum.conversions : null,
        roas: sum.spend > 0 ? sum.revenue / sum.spend : null,
        data: { campaigns: 1, creatives: 1, ...sum },
      });
    }
  }

  return candidates;
}

// ─── Feature 53: scan + persist learnings (deduped by dimensions) ────────────

export async function scanAndStoreLearnings(organizationId: string, businessBrainId: string) {
  const [adCandidates, crmRows] = await Promise.all([
    collectLearningCandidates(organizationId),
    collectSourceSalesRows(organizationId),
  ]);

  const findings: LearningFinding[] = [
    ...buildLearningsFromAdData(adCandidates, 6),
    ...buildLearningsFromCrmData(crmRows, 3),
  ];

  let stored = 0;
  for (const f of findings) {
    const existing = await prisma.marketingLearning.findFirst({
      where: {
        organizationId,
        source: f.source,
        audience: f.audience ?? null,
        platform: f.platform ?? null,
        contentTopic: f.contentTopic ?? null,
        status: "ACTIVE",
      },
    });
    if (existing) {
      await prisma.marketingLearning.update({
        where: { id: existing.id },
        data: { finding: f.finding, confidence: f.confidence, evidence: toJson(f.evidence) },
      });
    } else {
      await prisma.marketingLearning.create({
        data: {
          organizationId,
          businessBrainId,
          audience: f.audience ?? null,
          platform: f.platform ?? null,
          contentTopic: f.contentTopic ?? null,
          finding: f.finding,
          confidence: f.confidence,
          evidence: toJson(f.evidence),
          source: f.source,
        },
      });
    }
    stored += 1;
  }

  return { findings, stored, candidates: adCandidates.length, crmSources: crmRows.length };
}

// ─── Feature 54: promote proven outcomes into permanent memory ───────────────

async function upsertMemory(organizationId: string, businessBrainId: string, p: MemoryPromotion) {
  const existing = await prisma.marketingMemory.findFirst({
    where: { organizationId, businessBrainId, elementType: p.elementType, value: p.value, status: "ACTIVE" },
    select: { id: true },
  });
  if (existing) {
    await prisma.marketingMemory.update({
      where: { id: existing.id },
      data: { evidence: toJson(p.evidence), confirmations: { increment: 1 } },
    });
    return { created: false };
  }
  await prisma.marketingMemory.create({
    data: {
      organizationId,
      businessBrainId,
      elementType: p.elementType,
      value: p.value,
      evidence: toJson(p.evidence),
      confirmations: 1,
    },
  });
  return { created: true };
}

export async function promoteWinningToMemory(organizationId: string, businessBrainId: string) {
  const winners = await prisma.winningCreative.findMany({
    where: { organizationId, status: "ACTIVE" },
    orderBy: { timesWon: "desc" },
    take: 25,
  });
  let created = 0;
  for (const w of winners) {
    const promotion: MemoryPromotion = {
      elementType: mapElementType(w.elementType),
      value: w.value,
      evidence: JSON.stringify({ source: "WINNING_CREATIVE", creativeId: w.sourceCreativeId ?? null, metrics: w.metrics ?? {} }),
      source: "WINNING_CREATIVE",
    };
    const r = await upsertMemory(organizationId, businessBrainId, promotion);
    if (r.created) created += 1;
  }
  return { promoted: winners.length, created };
}

export async function promoteLearningsToMemoryStore(organizationId: string, businessBrainId: string) {
  const learnings = await prisma.marketingLearning.findMany({
    where: { organizationId, status: "ACTIVE", confidence: { in: ["HIGH", "MEDIUM"] } },
    take: 40,
  });
  const findings: LearningFinding[] = learnings.map((l) => ({
    audience: l.audience,
    platform: l.platform,
    contentTopic: l.contentTopic,
    finding: l.finding,
    confidence: l.confidence as LearningFinding["confidence"],
    evidence: (l.evidence as { campaigns: number; creatives: number; impressions: number; conversions: number; spend: number; revenue: number }) ?? { campaigns: 0, creatives: 0, impressions: 0, conversions: 0, spend: 0, revenue: 0 },
    source: (l.source as "AD_ANALYTICS") ?? "AD_ANALYTICS",
  }));
  const promotions = promoteLearningsToMemory(findings, "MEDIUM");
  let created = 0;
  for (const p of promotions) {
    const r = await upsertMemory(organizationId, businessBrainId, p);
    if (r.created) created += 1;
  }
  return { evaluated: findings.length, promoted: promotions.length, created };
}

export function getMemorySnapshot(organizationId: string) {
  return prisma.marketingMemory.findMany({
    where: { organizationId, status: "ACTIVE" },
    orderBy: [{ confirmations: "desc" }, { updatedAt: "desc" }],
    take: 50,
  });
}

// ─── Feature 55: strategy evolution (mints a new DRAFT version row) ──────────

export async function evolveStrategyFromEvidence(
  organizationId: string,
  businessBrainId: string,
  strategyId?: string,
) {
  const latest = await prisma.marketingStrategy.findFirst({
    where: { organizationId, ...(strategyId ? { id: strategyId } : {}) },
    orderBy: { version: "desc" },
  });
  if (!latest) throw new Error("No strategy to evolve");

  const [memory, learnings, revenueAgg, spendAgg] = await Promise.all([
    prisma.marketingMemory.findMany({
      where: { organizationId, status: "ACTIVE" },
      orderBy: { confirmations: "desc" },
      take: 30,
    }),
    prisma.marketingLearning.findMany({ where: { organizationId, status: "ACTIVE" }, take: 20 }),
    prisma.revenue.aggregate({ where: { organizationId }, _sum: { amount: true } }),
    prisma.adCampaignDaily.aggregate({ where: { organizationId }, _sum: { spend: true } }),
  ]);

  const sectionColumns = ["objective", "audience", "positioning", "offer", "channels", "contentPillars", "campaigns", "budget", "kpis"] as const;
  const sections: Record<string, unknown> = {};
  for (const col of sectionColumns) {
    const v = (latest as Record<string, unknown>)[col];
    if (v) sections[col] = v;
  }

  const spend = spendAgg._sum.spend ?? 0;
  const revenue = revenueAgg._sum.amount ?? 0;

  const result = evolveStrategyVersion({
    strategy: { sections },
    learnings: learnings.map((l): LearningFinding => ({
      audience: l.audience,
      platform: l.platform,
      contentTopic: l.contentTopic,
      finding: l.finding,
      confidence: l.confidence as LearningFinding["confidence"],
      evidence: (l.evidence as { campaigns: number; creatives: number; impressions: number; conversions: number; spend: number; revenue: number }) ?? { campaigns: 0, creatives: 0, impressions: 0, conversions: 0, spend: 0, revenue: 0 },
      source: "AD_ANALYTICS",
    })),
    memory: memory.map((m) => ({ elementType: m.elementType, value: m.value, evidence: JSON.stringify(m.evidence ?? {}), source: "LEARNING" as const })),
    stats: { revenue, spend, roas: spend > 0 ? revenue / spend : null },
  });

  // Merge revised sections over the current ones.
  const nextSections: Record<string, unknown> = { ...sections };
  for (const [area, value] of Object.entries(result.revised)) {
    const col = area === "channels" ? "channels" : area === "budget" ? "budget" : area;
    if (col in nextSections) nextSections[col] = value;
    else nextSections[col] = value;
  }

  const created = await prisma.marketingStrategy.create({
    data: {
      organizationId,
      businessBrainId,
      status: "DRAFT",
      version: (latest.version ?? 1) + 1,
      evolvedFromId: latest.id,
      basedOnLearnings: toJson(result.usedEvidence),
      evolutionLog: toJson({ summary: result.summary, applied: result.changes }),
      objective: nextSections.objective ? toJson(nextSections.objective) : undefined,
      audience: nextSections.audience ? toJson(nextSections.audience) : undefined,
      positioning: nextSections.positioning ? toJson(nextSections.positioning) : undefined,
      offer: nextSections.offer ? toJson(nextSections.offer) : undefined,
      channels: nextSections.channels ? toJson(nextSections.channels) : undefined,
      contentPillars: nextSections.contentPillars ? toJson(nextSections.contentPillars) : undefined,
      campaigns: nextSections.campaigns ? toJson(nextSections.campaigns) : undefined,
      budget: nextSections.budget ? toJson(nextSections.budget) : undefined,
      kpis: nextSections.kpis ? toJson(nextSections.kpis) : undefined,
    },
  });

  return { created, changes: result.changes, summary: result.summary, usedEvidence: result.usedEvidence };
}

// ─── Feature 56: experiment formulation from memory ──────────────────────────

export async function formulateExperimentPlan(
  organizationId: string,
  businessBrainId: string,
  input: { name: string; goal: string; metric?: string; platform?: string; campaignId?: string },
) {
  const [memory, learnings] = await Promise.all([
    prisma.marketingMemory.findMany({ where: { organizationId, status: "ACTIVE" }, take: 20 }),
    prisma.marketingLearning.findMany({ where: { organizationId, status: "ACTIVE" }, take: 10 }),
  ]);

  const plan = formulateExperiment({
    goal: input.goal,
    metric: input.metric,
    platform: input.platform,
    memory: memory.map((m) => ({
      elementType: m.elementType,
      value: m.value,
      evidence: JSON.stringify(m.evidence ?? {}),
      source: "LEARNING" as const,
    })),
    learnings: learnings.map((l): LearningFinding => ({
      audience: l.audience,
      platform: l.platform,
      contentTopic: l.contentTopic,
      finding: l.finding,
      confidence: l.confidence as LearningFinding["confidence"],
      evidence: { campaigns: 0, creatives: 0, impressions: 0, conversions: 0, spend: 0, revenue: 0 },
      source: "AD_ANALYTICS",
    })),
  });

  const experiment = await prisma.experiment.create({
    data: {
      organizationId,
      businessBrainId,
      campaignId: input.campaignId ?? null,
      name: input.name,
      hypothesis: plan.hypothesis,
      metric: plan.metric,
      status: "DRAFT",
      variantA: toJson(plan.variants[0] ?? { key: "A", label: "Control" }),
      variantB: toJson(plan.variants[1] ?? { key: "B", label: "Variation" }),
      durationDays: plan.durationDays,
      successMetric: plan.successCriterion,
      plan: toJson(plan),
    },
  });

  return { experiment, plan };
}

// ─── Feature 57: recommendation cards (persisted, deduped) ───────────────────

export async function generateRecommendationCards(organizationId: string, businessBrainId: string) {
  const evidence = await collectCampaignEvidence(organizationId);
  const anomalies: AnomalyFlag[] = detectCampaignAnomalies(evidence);

  const scored = scoreCreatives(evidence.map((c) => ({ id: c.id, label: c.name, rows: c.dailies })));
  const winner = pickWinningCreative(scored);
  const cpas = scored.filter((s) => s.cpa > 0).map((s) => (s.cpa ?? 0)).sort((a, b) => a - b);
  const medianCpa = cpas.length ? cpas[Math.floor(cpas.length / 2)] : 0;
  const outperform = winner && winner.cpa && winner.cpa > 0 && medianCpa > 0 ? medianCpa / winner.cpa : 1;

  // Stale content topic: no topic-tracking exists yet, so skip unless a solid
  // account winner exists — the all-clear card covers the empty state.
  const draft: DraftRecommendation[] = generateRecommendations({
    anomalies: anomalies.map((a) => ({ title: a.title, severity: a.severity === "critical" ? "critical" : "warning", detail: a.detail, entityId: a.key })),
    winningCreative: winner && outperform >= 1.3 ? { creativeId: winner.id, label: winner.label, outperform } : null,
    staleTopic: null,
    fatiguedCount: 0,
  });

  let created = 0;
  const persisted: Array<Awaited<ReturnType<typeof prisma.recommendation.create>>> = [];
  for (const r of draft) {
    const existing = await prisma.recommendation.findFirst({
      where: { organizationId, status: "OPEN", title: r.title, source: r.source },
      select: { id: true },
    });
    if (existing) {
      await prisma.recommendation.update({ where: { id: existing.id }, data: { updatedAt: new Date() } });
      continue;
    }
    const row = await prisma.recommendation.create({
      data: {
        organizationId,
        businessBrainId,
        priority: r.priority,
        category: r.category,
        title: r.title,
        detail: r.detail,
        action: r.action,
        actionLabel: r.actionLabel ?? null,
        href: r.href ?? null,
        source: r.source,
        payload: r.payload ? toJson(r.payload) : undefined,
      },
    });
    persisted.push(row);
    created += 1;
  }

  return { draft, persisted, created, anomalyCount: anomalies.filter((a) => a.severity === "critical").length };
}

// ─── Feature 58: autopilot config helpers ────────────────────────────────────

export async function getAutopilotConfig(organizationId: string, businessBrainId: string) {
  const existing = await prisma.autopilotConfig.findFirst({ where: { organizationId, businessBrainId } });
  if (existing) return existing;
  return prisma.autopilotConfig.create({
    data: { organizationId, businessBrainId, level: "ASSISTANT", enabled: false, limits: {} },
  });
}

// ─── Feature 59: marketing rules helpers ─────────────────────────────────────

export async function rulesForOrganization(organizationId: string) {
  return prisma.marketingRule.findMany({
    where: { organizationId, enabled: true },
    orderBy: { createdAt: "asc" },
  });
}

export async function checkCompliance(organizationId: string, text: string) {
  const rules = await rulesForOrganization(organizationId);
  const violations = checkTextAgainstRules(text, rules.map((r) => ({ type: r.type, category: r.category, value: r.value, description: r.description })));
  return { compliant: violations.length === 0, violations, rules: rules.length };
}

export async function rulesPromptForOrg(organizationId: string) {
  const rules = await rulesForOrganization(organizationId);
  return renderRulesForPrompt(rules.map((r) => ({ type: r.type, category: r.category, value: r.value, description: r.description })));
}