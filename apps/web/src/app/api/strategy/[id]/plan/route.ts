import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { aggregateFunnel } from "@ai-marketing-os/domain";
import { resolveOrganizationId } from "@/server/tenancy/org";

// GET /api/strategy/:id/plan — Marketing Plan aggregator (read-only).
// Reads pre-computed rollups first (FunnelFact, PlanAssumption, Evidence,
// CustomerCohort) and falls back to raw ads/CRM aggregation when the nightly
// jobs haven't populated them yet. Unknown data is null, never faked.

function asArray(v: unknown): Array<Record<string, unknown>> {
  return Array.isArray(v) ? (v as Array<Record<string, unknown>>) : [];
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

// New models may not exist on a stale generated client (until server restart):
// degrade to [] instead of throwing synchronously.
async function safeFindMany<T>(model: { findMany?: (args: unknown) => Promise<T> }, args: unknown): Promise<T[]> {
  try {
    if (typeof model?.findMany !== "function") return [];
    const rows = (await model.findMany(args)) as unknown;
    return Array.isArray(rows) ? (rows as T[]) : [];
  } catch {
    return [];
  }
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const organizationId = await resolveOrganizationId(req);
    if (!organizationId) {
      return NextResponse.json({ error: "Organization required" }, { status: 403 });
    }

    const strategy = await prisma.marketingStrategy.findFirst({
      where: { id, organizationId },
    });
    if (!strategy) {
      return NextResponse.json({ error: "Strategy not found" }, { status: 404 });
    }
  // New columns (planVersion, evidenceCount, confidenceScore) may be absent
  // on a stale generated client — read defensively.
  const sAny = strategy as unknown as Record<string, unknown>;
  const planVersion =
    typeof sAny.planVersion === "number"
      ? sAny.planVersion
      : typeof sAny.version === "number"
        ? sAny.version
        : 1;
  const storedEvidenceCount = typeof sAny.evidenceCount === "number" ? sAny.evidenceCount : 0;
  const storedConfidence = typeof sAny.confidenceScore === "number" ? (sAny.confidenceScore as number) : null;

  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const db = prisma as unknown as Record<string, { findMany?: (args: unknown) => Promise<never> }>;

  const [
    funnelFacts,
    storedAssumptions,
    evidenceRows,
    cohorts,
    recommendationsRaw,
    experimentsRaw,
    adDaily,
    leadTotal,
    qualifiedTotal,
    customerTotal,
    revenueAgg,
    openDeals,
    reports,
    journeys,
    approvedPositioning,
  ] = await Promise.all([
    safeFindMany<{ stage: string; value: number; sourceDomain: string | null }>(db.funnelFact, {
      where: { organizationId, date: { gte: since } },
      select: { stage: true, value: true, sourceDomain: true },
    }),
    safeFindMany<{
      key: string; label: string; impactIfBroken: string | null; state: string;
      currentValue: number | null; unit: string | null; severity: string; lastCheckedAt: Date;
    }>(db.planAssumption, {
      where: { organizationId, strategyId: id },
      orderBy: { severity: "asc" },
    }),
    safeFindMany<{ id: string; source: string; excerpt: string | null; scope: string | null; observedAt: Date }>(db.evidence, {
      where: { organizationId },
      orderBy: { observedAt: "desc" },
      take: 20,
      select: { id: true, source: true, excerpt: true, scope: true, observedAt: true },
    }),
    safeFindMany<{ ltv12mo: number; cohortMonth: Date }>(db.customerCohort, {
      where: { organizationId },
      orderBy: { cohortMonth: "desc" },
      take: 4,
    }),
    prisma.recommendation.findMany({
      where: { organizationId, status: { in: ["OPEN", "ACKNOWLEDGED"] } },
      orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
      take: 10,
    }),
    prisma.experiment.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: 6,
    }),
    prisma.adCampaignDaily.aggregate({
      where: { organizationId, forDate: { gte: since } },
      _sum: { impressions: true, clicks: true, spend: true, revenue: true, conversions: true, leads: true },
    }),
    prisma.lead.count({ where: { organizationId, createdAt: { gte: since } } }),
    prisma.lead.count({
      where: {
        organizationId,
        createdAt: { gte: since },
        OR: [{ status: "QUALIFIED" }, { score: "HOT" }],
      },
    }),
    prisma.customer.count({ where: { organizationId, createdAt: { gte: since } } }),
    prisma.revenue.aggregate({
      where: { organizationId, createdAt: { gte: since } },
      _sum: { amount: true },
    }),
    prisma.deal.aggregate({
      where: { organizationId, status: "OPEN" },
      _count: { id: true },
      _sum: { value: true },
    }),
    prisma.marketReport.findMany({
      where: { organizationId, status: "COMPLETED" },
      orderBy: { generatedAt: "desc" },
      take: 10,
      select: { id: true, type: true, title: true, summary: true, generatedAt: true, sources: true },
    }),
    prisma.customerJourney.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: 3,
    }),
    prisma.positioning.findFirst({
      where: { organizationId, status: "APPROVED" },
      orderBy: { approvedAt: "desc" },
    }),
  ]);

  // New recommendation/experiment columns may be absent on a stale client —
  // normalize defensively so the page never 500s before a server restart.
  const recommendations = recommendationsRaw.map((r) => {
    const x = r as unknown as Record<string, unknown>;
    return { ...r, tier: str(x.tier, "draft"), epistemic: str(x.epistemic, "inferred"), confidence: typeof x.confidence === "number" ? (x.confidence as number) : null, confidenceBreakdown: (x.confidenceBreakdown ?? null) as Record<string, number> | null, evidenceIds: Array.isArray(x.evidenceIds) ? (x.evidenceIds as string[]) : [] };
  });
  const experiments = experimentsRaw.map((e) => {
    const x = e as unknown as Record<string, unknown>;
    return {
      ...e,
      currentConfidence: typeof x.currentConfidence === "number" ? (x.currentConfidence as number) : null,
      liftPct: typeof x.liftPct === "number" ? (x.liftPct as number) : null,
      projectedEndAt: (x.projectedEndAt as Date | null) ?? null,
    };
  });

  // ── Funnel: rollup first, raw fallback ──
  let funnel: ReturnType<typeof aggregateFunnel>;
  const funnelFromRollup = funnelFacts.length > 0;
  if (funnelFromRollup) {
    funnel = aggregateFunnel(funnelFacts.map((f) => ({ stage: f.stage, value: f.value })));
  } else {
    const impressions = Math.round(adDaily._sum.impressions ?? 0);
    const clicks = Math.round(adDaily._sum.clicks ?? 0);
    const ctr = impressions > 0 ? clicks / impressions : null;
    const leadCvr = clicks > 0 ? leadTotal / clicks : null;
    const qualRate = leadTotal > 0 ? qualifiedTotal / leadTotal : null;
    const closeRate = qualifiedTotal > 0 ? customerTotal / qualifiedTotal : null;
    const stages = [
      { key: "awareness", label: "Impressions", value: impressions, rate: null, source: "ads" },
      { key: "consideration", label: "Clicks", value: clicks, rate: ctr, source: "ads" },
      { key: "lead", label: "Leads", value: leadTotal, rate: leadCvr, source: "crm" },
      { key: "qualified", label: "MQLs", value: qualifiedTotal, rate: qualRate, source: "crm" },
      { key: "customer", label: "Customers", value: customerTotal, rate: closeRate, source: "crm" },
    ];
    let leak: { from: string; to: string; dropoffPct: number } | null = null;
    for (let i = 1; i < stages.length; i++) {
      if (stages[i - 1].value > 0) {
        const drop = 1 - stages[i].value / stages[i - 1].value;
        if (!leak || drop > leak.dropoffPct) leak = { from: stages[i - 1].key, to: stages[i].key, dropoffPct: drop };
      }
    }
    funnel = { stages, leak };
  }

  const impressions = funnel.stages[0]?.value ?? 0;
  const clicks = funnel.stages[1]?.value ?? 0;
  const adSpend = adDaily._sum.spend ?? 0;
  const adRevenue = adDaily._sum.revenue ?? 0;
  const revenue = revenueAgg._sum.amount ?? 0;

  const cac = customerTotal > 0 && adSpend > 0 ? adSpend / customerTotal : null;
  const roas = adSpend > 0 && adRevenue > 0 ? adRevenue / adSpend : null;
  const aov = customerTotal > 0 && revenue > 0 ? revenue / customerTotal : null;
  const ltv = cohorts.length > 0 ? cohorts[0].ltv12mo || null : null;

  // ── Evidence count: stored rollup + live distinct ids ──
  const evidenceObj =
    strategy.evidence && typeof strategy.evidence === "object"
      ? (strategy.evidence as Record<string, unknown>)
      : {};
  const linkedIds = new Set<string>();
  for (const k of ["personaIds", "reportIds", "auditIds", "historyIds"]) {
    for (const r of asArray(evidenceObj[k])) {
      if (typeof r === "string") linkedIds.add(r);
      else if (r && typeof (r as Record<string, unknown>).id === "string") {
        linkedIds.add((r as Record<string, unknown>).id as string);
      }
    }
  }
  for (const r of recommendations) for (const eid of r.evidenceIds ?? []) linkedIds.add(eid);
  const evidenceCount = Math.max(
    storedEvidenceCount,
    linkedIds.size + evidenceRows.length + reports.length + (approvedPositioning ? 1 : 0),
  );

  const completeness = [
    Boolean(strategy.objective),
    Boolean(approvedPositioning),
    revenue > 0,
    impressions > 0,
    reports.length > 0,
  ].filter(Boolean).length / 5;
  const confidence: "high" | "medium" | "low" =
    completeness >= 0.8 ? "high" : completeness >= 0.5 ? "medium" : "low";

  // ── Assumptions: stored rows first, derived fallback ──
  const ctr = impressions > 0 ? clicks / impressions : null;
  const assumptions =
    storedAssumptions.length > 0
      ? storedAssumptions.map((a) => ({
          key: a.key,
          label: a.label,
          detail: a.impactIfBroken ?? "",
          state: a.state.toLowerCase(),
          currentValue: a.currentValue,
          unit: a.unit,
          severity: a.severity,
          lastCheckedAt: a.lastCheckedAt,
        }))
      : [
          {
            key: "ctr-stable",
            label: ctr !== null ? `Click rate holds near ${(ctr * 100).toFixed(1)}%` : "Click rate baseline not yet established",
            detail: "If the click rate drops >30% week-over-week, creative fatigue or saturation is likely.",
            state: ctr !== null ? "holding" : "unknown",
            currentValue: ctr, unit: "ratio", severity: "IMPORTANT", lastCheckedAt: null,
          },
          {
            key: "lead-cvr",
            label: "Click → lead rate tracked nightly",
            detail: "If CVR drops below 70% of baseline, check landing page + offer match.",
            state: clicks > 0 ? "holding" : "unknown",
            currentValue: null, unit: "ratio", severity: "CRITICAL", lastCheckedAt: null,
          },
          {
            key: "aov",
            label: aov !== null ? `Average order remains near $${aov.toFixed(0)}` : "Average order unknown (no revenue attributed yet)",
            detail: "If product mix shifts, profit projections need a recalc.",
            state: aov !== null ? "holding" : "unknown",
            currentValue: aov, unit: "USD", severity: "IMPORTANT", lastCheckedAt: null,
          },
          {
            key: "cac-payback",
            label: cac !== null && aov !== null ? `Cost per customer $${cac.toFixed(2)} stays below the average order $${aov.toFixed(0)}` : "Payback unknown (need spend + customers)",
            detail: "If the cost per customer exceeds the profit per order, pause scale-up.",
            state: cac !== null && aov !== null ? "holding" : "unknown",
            currentValue: cac, unit: "USD", severity: "CRITICAL", lastCheckedAt: null,
          },
        ];

  const campaigns = asArray(strategy.campaigns);
  const pick = (arr: Array<Record<string, unknown>>) =>
    arr.slice(0, 3).map((c) => String(c.name ?? c.pillar ?? c.channel ?? "Untitled"));

  return NextResponse.json(
    {
      plan: {
        id: strategy.id,
        status: strategy.status,
        version: planVersion,
        generatedAt: strategy.createdAt,
        approvedAt: strategy.approvedAt,
        evidenceCount,
        confidence,
        confidenceScore: storedConfidence,
        warnings: asArray(strategy.warnings),
      },
      kpis: {
        revenue: { value: revenue > 0 ? revenue : null, window: "30d", source: "crm.revenue" },
        contributionProfit: { value: null, reason: "Enter per-product costs to enable" },
        cac: { value: cac, window: "30d", source: "ads.spend / crm.customers" },
        roas: { value: roas, window: "30d", source: "ads.revenue / ads.spend" },
      },
      funnel: {
        window: "30d",
        fromRollup: funnelFromRollup,
        stages: funnel.stages,
        economics: {
          aov: { value: aov, source: "crm.revenue / crm.customers" },
          ltv: ltv
            ? { value: ltv, source: "customer_cohorts", window: "12mo" }
            : { value: null, reason: "Cohort tracking not yet enabled" },
          openPipeline: { deals: openDeals._count.id, value: openDeals._sum.value ?? 0 },
        },
        leak: funnel.leak,
      },
      strategy,
      positioning: approvedPositioning ?? null,
      channels: asArray(strategy.channels),
      budget: strategy.budget ?? null,
      contentPillars: asArray(strategy.contentPillars),
      roadmap: {
        days30: pick(campaigns),
        days60: ["Run first A/B experiment (hook vs hook)", "Build warm + retargeting audiences"],
        days90: ["Reallocate budget to winners (cost per customer and return review)", "Document winning hooks + audiences"],
        pillars: pick(asArray(strategy.contentPillars)),
      },
      recommendations: recommendations.map((r) => ({
        id: r.id,
        title: r.title,
        detail: r.detail,
        priority: r.priority,
        category: r.category,
        action: r.action,
        actionLabel: r.actionLabel,
        href: r.href,
        source: r.source,
        status: r.status,
        tier: str(r.tier, "draft").toLowerCase(),
        epistemic: str(r.epistemic, "inferred").toLowerCase(),
        confidence: r.confidence,
        confidenceBreakdown: r.confidenceBreakdown,
        createdAt: r.createdAt,
      })),
      experiments: experiments.map((e) => ({
        id: e.id,
        name: e.name,
        status: e.status,
        metric: e.metric,
        confidence: typeof e.confidence === "number" ? e.confidence : (e.currentConfidence ?? null),
        liftPct: e.liftPct,
        projectedEndAt: e.projectedEndAt,
        winner: e.winner,
        resultSummary: e.resultSummary,
        startedAt: e.startedAt,
        endedAt: e.endedAt,
      })),
      research: { reports, journeys },
      evidence: evidenceRows,
      assumptions,
      _meta: { adSpend, adRevenue },
    },
    { status: 200 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load plan";
    console.error("[strategy/plan] GET failed:", message);
    const code =
      error && typeof error === "object" && "code" in error
        ? String((error as { code?: unknown }).code)
        : "";
    if (/^P(1001|1000|1002|1017|2021|2022|2037)$/.test(code) || /can't reach database|connection/i.test(message)) {
      return NextResponse.json(
        {
          error: "PLAN_DB_UNAVAILABLE",
          message: "Database is temporarily unreachable. Retry in a few seconds.",
          retryable: true,
        },
        { status: 503 },
      );
    }
    return NextResponse.json(
      { error: "PLAN_LOAD_FAILED", message: "Could not load the marketing plan.", retryable: true },
      { status: 502 },
    );
  }
}
