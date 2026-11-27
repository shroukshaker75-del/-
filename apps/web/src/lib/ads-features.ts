import { prisma, Prisma } from "@ai-marketing-os/db";
import { z } from "zod";
import {
  summarizePerformance,
  dailyTrendSeries,
  scoreCreatives,
  pickWinningCreative,
  analyzeHookPatterns,
  extractWinningElements,
  suggestVariations,
  detectFatigue,
  detectCampaignAnomalies,
  evaluateExperiment,
  computeAttribution,
  type AdMetricRowWithDate,
  type HookRecord,
  type CampaignEvidence,
  type WinningElement,
  type AttributionReport,
} from "@ai-marketing-os/domain";

// ─── Features 40–49: ads intelligence orchestration (web layer) ──────────────
// Evidence collection + persistence for the ads dashboard, creative analytics,
// hook intelligence, winning memory, analyst, anomalies, fatigue, A/B verdicts,
// conversions and attribution. All decision math lives in the domain package —
// this file only moves data in and out of Prisma.

/** JSON-safe payload for Prisma Json fields (strips Dates, keeps plain values). */
function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

// ─── Feature 40 + 45: campaign performance + anomaly evidence ────────────────

export async function collectCampaignEvidence(organizationId: string): Promise<CampaignEvidence[]> {
  const campaigns = await prisma.adCampaign.findMany({
    where: { organizationId },
    orderBy: { createdAt: "asc" },
    include: { dailyMetrics: { orderBy: { forDate: "asc" } } },
  });
  return campaigns.map((c) => ({
    id: c.id,
    name: c.name,
    platform: c.platform,
    status: c.status,
    dailies: c.dailyMetrics.map((d): AdMetricRowWithDate => ({
      date: d.forDate,
      spend: d.spend,
      impressions: d.impressions,
      reach: d.reach,
      clicks: d.clicks,
      leads: d.leads,
      conversions: d.conversions,
      revenue: d.revenue,
      frequency: d.frequency,
    })),
  }));
}

/** Dashboard payload for Feature 40: totals + daily trend + per-campaign rows. */
export async function buildPerformanceSnapshot(organizationId: string) {
  const evidence = await collectCampaignEvidence(organizationId);
  const allRows = evidence.flatMap((c) => c.dailies);
  const summary = summarizePerformance(allRows);
  const trend = dailyTrendSeries(allRows);

  const perCampaign = evidence.map((c) => ({
    campaign: { id: c.id, name: c.name, platform: c.platform, status: c.status },
    summary: summarizePerformance(c.dailies),
  }));

  return {
    total: summary,
    trend,
    perCampaign,
    campaignsCount: evidence.length,
    generatedAt: new Date().toISOString(),
  };
}

// ─── Feature 41: creative analytics ───────────────────────────────────────────

export async function collectCreativeEvidence(organizationId: string, campaignId?: string) {
  const creatives = await prisma.adCreative.findMany({
    where: {
      organizationId,
      ...(campaignId ? { adCampaignId: campaignId } : {}),
    },
    orderBy: { createdAt: "asc" },
    include: {
      adCampaign: { select: { platform: true } },
      adCampaignDaily: { orderBy: { forDate: "asc" } },
    },
  });

  return creatives.map((creative) => ({
    id: creative.id,
    label: `${creative.variant} · ${(creative.headline ?? "").slice(0, 48) || creative.primaryText.slice(0, 48)}`,
    campaignId: creative.adCampaignId,
    adAccountId: creative.adAccountId,
    variant: creative.variant,
    headline: creative.headline,
    primaryText: creative.primaryText,
    cta: creative.cta,
    mediaPrompt: creative.mediaPrompt,
    platform: creative.adCampaign?.platform ?? undefined,
    rows: creative.adCampaignDaily.map((d) => ({
      spend: d.spend,
      impressions: d.impressions,
      reach: d.reach,
      clicks: d.clicks,
      leads: d.leads,
      conversions: d.conversions,
      revenue: d.revenue,
    })),
  }));
}

// ─── Feature 42: hook intelligence ─────────────────────────────────────────────

export async function collectHookRecords(organizationId: string): Promise<HookRecord[]> {
  const hooks = await prisma.adHook.findMany({
    where: { organizationId, status: { in: ["TRACKING", "WINNING"] } },
    orderBy: { createdAt: "asc" },
  });
  return hooks.map((h) => ({
    text: h.text,
    hookType: h.hookType as HookRecord["hookType"],
    platform: h.platform,
    impressions: h.impressions,
    clicks: h.clicks,
    conversions: h.conversions,
    watchTimeSeconds: h.watchTimeSeconds,
    cpa: h.cpa ?? null,
    revenue: h.revenue ?? null,
    ctr: h.ctr ?? null,
  }));
}

/**
 * Feature 42: run the pattern-discovery pass over recorded hooks and persist the
 * aggregate (`performance.insights`) back onto each hook row for the dashboard.
 */
export async function runHookAnalysis(organizationId: string) {
  const hooks = await prisma.adHook.findMany({ where: { organizationId, status: { in: ["TRACKING", "WINNING"] } } });
  const analysis = analyzeHookPatterns(
    hooks.map((h) => ({
      text: h.text,
      hookType: classifyDbHookType(h.hookType),
      impressions: h.impressions,
      clicks: h.clicks,
      conversions: h.conversions,
      watchTimeSeconds: h.watchTimeSeconds,
      cpa: h.cpa ?? null,
      revenue: h.revenue ?? null,
      ctr: h.ctr ?? null,
    })),
  );
  const payload = {
    pattern: "grouped average",
    best: analysis.best,
    worst: analysis.worst,
    patterns: analysis.patterns,
  };
  const payloadJson = toJson(payload);

  await prisma.$transaction(
    hooks.map((h) =>
      prisma.adHook.update({
        where: { id: h.id },
        data: {
          status:
            analysis.best === (h.hookType as HookRecord["hookType"]) ? "WINNING" : "TRACKING",
          performance: { ...((h.performance ?? {}) as Record<string, unknown>), insights: payloadJson },
        },
      }),
    ),
  );
  return analysis;
}

function classifyDbHookType(type: string): HookRecord["hookType"] {
  const hooks = ["CURIOSITY", "DISCOUNT", "EDUCATION", "SOCIAL_PROOF", "URGENCY", "PAIN_POINT", "RESULT", "QUESTION", "OTHER"] as const;
  return hooks.includes(type as (typeof hooks)[number]) ? (type as HookRecord["hookType"]) : "OTHER";
}

// ─── Feature 43: winning creative memory ───────────────────────────────────────

/** Score all creatives and persist the winners' provenance into WinningCreative. */
export async function runWinningScan(organizationId: string) {
  const all = await collectCreativeEvidence(organizationId);
  const scores = scoreCreatives(
    all.map((c) => ({ id: c.id, label: c.label, rows: c.rows })),
  );
  const winner = pickWinningCreative(scores);
  const elements = extractWinningElements({
    samples: all.map((c) => ({
      id: c.id,
      label: c.label,
      headline: c.headline,
      primaryText: c.primaryText,
      cta: c.cta,
      mediaPrompt: c.mediaPrompt,
      platform: c.platform,
    })),
    scores,
  });

  const brain = await prisma.businessBrain.findUnique({ where: { organizationId } });
  const now = new Date();
  let saved = 0;
  if (brain) {
    for (const e of elements) {
      await upsertWinningElement(organizationId, brain.id, e, now);
      saved += 1;
    }
  }
  return { scores, winner, saved };
}

async function upsertWinningElement(organizationId: string, businessBrainId: string, element: WinningElement, now: Date) {
  const lookup = await prisma.winningCreative.findFirst({
    where: { businessBrainId, elementType: element.elementType, value: element.value },
    select: { id: true, timesWon: true, metrics: true },
  });
  if (lookup) {
    const old = (lookup.metrics ?? {}) as Record<string, unknown>;
    const merged = { ...(old ?? {}), ...element.metrics, updatedAt: now.toISOString() };
    await prisma.winningCreative.update({
      where: { id: lookup.id },
      data: {
        timesWon: lookup.timesWon + 1,
        lastWonAt: now,
        metrics: merged as Prisma.InputJsonValue,
      },
    });
  } else {
    await prisma.winningCreative.create({
      data: {
        organizationId,
        businessBrainId,
        sourceCreativeId: element.evidence.sourceCreativeId,
        elementType: element.elementType,
        value: element.value,
        evidence: element.evidence as unknown as Prisma.InputJsonValue,
        metrics: element.metrics as unknown as Prisma.InputJsonValue,
        timesWon: 1,
        lastWonAt: now,
        status: "ACTIVE",
      },
    });
  }
}

// ─── Feature 45: anomaly detection → alerts ────────────────────────────────────

export async function runAnomalyScan(organizationId: string) {
  const evidence = await collectCampaignEvidence(organizationId);
  const flags = detectCampaignAnomalies(evidence);

  const brain = await prisma.businessBrain.findUnique({ where: { organizationId } });
  for (const flag of flags) {
    const existing = await prisma.alert.findFirst({
      where: { organizationId, title: flag.title },
      select: { id: true },
    });
    if (existing) continue;
    await prisma.alert.create({
      data: {
        organizationId,
        businessBrainId: brain?.id ?? null,
        title: flag.title,
        detail: flag.detail,
        severity: flag.severity,
        href: flag.href,
      },
    });
  }
  return { flags, alertsCreated: flags.length, generatedAt: new Date().toISOString() };
}

// ─── Feature 46: creative fatigue + refresh suggestions ───────────────────────

export async function runFatigueScan(organizationId: string) {
  const creatives = await prisma.adCreative.findMany({
    where: { organizationId, status: { in: ["APPROVED", "LAUNCHED"] } },
    include: { adCampaignDaily: { orderBy: { forDate: "asc" } } },
  });

  const brain = await prisma.businessBrain.findUnique({ where: { organizationId } });
  const updated: Array<{ id: string; name: string; fatigued: boolean; reason: string; declinePct: number }> = [];
  const now = new Date();

  for (const c of creatives) {
    const series = c.adCampaignDaily.map((d) => ({ date: d.forDate, ctr: d.impressions > 0 ? (d.clicks / d.impressions) * 100 : 0, impressions: d.impressions }));
    const verdict = detectFatigue(series);
    if (verdict.reason === "TRENDING_DOWN") {
      let refreshSuggestions: Prisma.InputJsonValue | null = c.refreshSuggestions as Prisma.InputJsonValue | null;
      if (!refreshSuggestions) {
        const memory = await prisma.winningCreative.findMany({
          where: { organizationId, status: "ACTIVE" },
          orderBy: { timesWon: "desc" },
          take: 10,
        });
        const elements: WinningElement[] = memory.map((m) => ({
          elementType: m.elementType,
          value: m.value,
          metrics: { ctr: null, cpa: null, roas: null, clicks: 0, conversions: 0 },
          evidence: { sourceCreativeId: m.sourceCreativeId ?? "", sourceLabel: "" },
        }));
        refreshSuggestions = toJson({ ideas: suggestVariations(elements) });
      }
      await prisma.adCreative.update({
        where: { id: c.id },
        data: {
          fatigued: true,
          fatiguedAt: c.fatiguedAt ?? now,
          fatigueNote: verdict.reason === "TRENDING_DOWN"
            ? `Click rate fell ${verdict.declinePct}% from ${verdict.baselineCtr}% to ${verdict.recentCtr}%.`
            : c.fatigueNote,
          refreshSuggestions,
        },
      });
      updated.push({ id: c.id, name: (c.headline ?? c.primaryText).slice(0, 60), fatigued: true, reason: verdict.reason, declinePct: verdict.declinePct });
    } else if (c.fatigued) {
      await prisma.adCreative.update({
        where: { id: c.id },
        data: { fatigued: false, fatiguedAt: null, fatigueNote: null },
      });
      updated.push({ id: c.id, name: (c.headline ?? c.primaryText).slice(0, 60), fatigued: false, reason: "HEALTHY", declinePct: 0 });
    }
  }
  return { scanned: creatives.length, updated, brainPresent: Boolean(brain), generatedAt: now.toISOString() };
}

// ─── Feature 44: AI ad analyst (daily report) ─────────────────────────────────

export async function runDailyReport(organizationId: string, opts: { withNarrative?: boolean } = {}) {
  const snapshot = await buildPerformanceSnapshot(organizationId);
  const brain = await prisma.businessBrain.findUnique({ where: { organizationId } });
  const reportDate = new Date();
  reportDate.setUTCHours(0, 0, 0, 0);

  const summary =
    `Spend ${snapshot.total.spend} → ${snapshot.total.conversions} conversions (cost per customer ${snapshot.total.cpa}, click rate ${snapshot.total.ctr}%, return ${snapshot.total.roas}) across ${snapshot.campaignsCount} campaigns.`;

  let narrative: unknown = null;
  if (opts.withNarrative && brain) {
    try {
      const { getMeteredGateway } = await import("@/lib/ai-gateway");
      const gateway = getMeteredGateway({ organizationId, feature: "ads/analyst", step: "daily-report" });
      narrative = await gateway.generateStructuredOutput(
        ["You summarize daily ad performance for a non-technical founder.", "Return JSON: { summary, topInsight, actionItem }", "Data: " + JSON.stringify(snapshot)].join("\n"),
        z.object({
          summary: z.string().nullable(),
          topInsight: z.string().nullable(),
          actionItem: z.string().nullable(),
        }),
      );
    } catch {
      narrative = null; // LLM optional — deterministic summary always stands.
    }
  }

  const payload = {
    summary,
    content: {
      sections: [
        { title: "Headline", body: summary },
        ...(narrative ? [{ title: "AI insight", body: (narrative as { summary?: string }).summary ?? null }] : []),
      ],
      actionItems: narrative ? [{ body: (narrative as { actionItem?: string }).actionItem ?? null }] : [],
    },
    metrics: {
      total: snapshot.total,
      perCampaign: snapshot.perCampaign.map((c) => ({ name: c.campaign.name, platform: c.campaign.platform, summary: c.summary })),
    },
    insights: narrative ?? { topInsight: null, actionItem: null },
  };

  const report = await prisma.adAnalystReport.upsert({
    where: { organizationId_reportDate: { organizationId, reportDate } },
    create: {
      organizationId,
      businessBrainId: brain?.id ?? "",
      reportDate,
      type: "DAILY",
      summary,
      content: toJson(payload.content),
      metrics: toJson(payload.metrics),
      insights: toJson(payload.insights),
      status: "COMPLETED",
      generatedAt: new Date(),
    },
    update: {
      summary,
      content: toJson(payload.content),
      metrics: toJson(payload.metrics),
      insights: toJson(payload.insights),
      status: "COMPLETED",
      generatedAt: new Date(),
    },
  });

  return { report, snapshot };
}

// ─── Feature 47: A/B experiment verdict ───────────────────────────────────────

/** Evaluate metrics recorded on running experiments; persist verdict + rounds. */
export async function evaluateExperimentVerdict(organizationId: string, experimentId: string) {
  const experiment = await prisma.experiment.findFirst({
    where: { id: experimentId, organizationId },
  });
  if (!experiment) return null;

  const a = (experiment.variantA ?? {}) as Record<string, unknown>;
  const b = (experiment.variantB ?? {}) as Record<string, unknown>;
  const toMetrics = (v: Record<string, unknown>) => ({
    clicks: Number(v.clicks ?? 0),
    conversions: Number(v.conversions ?? 0),
    impressions: Number(v.impressions ?? 0),
    spend: Number(v.spend ?? 0),
    revenue: Number(v.revenue ?? 0),
  });
  const metric = (experiment.metric ?? "CONVERSION_RATE") as "CTR" | "CONVERSION_RATE" | "CPA" | "REVENUE";
  const verdict = evaluateExperiment(metric, toMetrics(a), toMetrics(b));

  const result = {
    ...(experiment.result as Record<string, unknown> | null),
    lastEval: verdict.result,
    winner: verdict.winner,
    confidence: verdict.confidence ?? experiment.confidence ?? null,
    sampleSize: verdict.sampleSize,
  };

  const updated = await prisma.experiment.update({
    where: { id: experimentId },
    data: {
      confidence: verdict.confidence,
      sampleSize: toJson(verdict.sampleSize),
      result: toJson(result),
      winner: verdict.winner === "INCONCLUSIVE" ? null : verdict.winner,
      status: verdict.winner === "INCONCLUSIVE" && experiment.status === "RUNNING" ? "RUNNING" : experiment.status,
    },
  });

  return { verdict, experiment: updated };
}

// ─── Feature 48 + 49: conversions + multi-touch attribution ───────────────────

export interface ConversionIngest {
  sourceKey: string;
  conversionId: string;
  eventType: "AD_CLICK" | "WEBSITE_VISIT" | "LEAD" | "PURCHASE";
  value?: number;
  source?: string;
  occurredAt?: string;
  adCampaignId?: string;
  adCreativeId?: string;
  adAccountId?: string;
  metadata?: Record<string, unknown>;
}

/** Idempotently record one conversion touchpoint (deduped on sourceKey). */
export async function recordConversion(organizationId: string, input: ConversionIngest) {
  const brain = await prisma.businessBrain.findUnique({ where: { organizationId } });
  if (!brain) return { recorded: false, reason: "NO_BRAIN" };

  const existing = await prisma.conversionEvent.findUnique({
    where: { organizationId_sourceKey: { organizationId, sourceKey: input.sourceKey } },
    select: { id: true },
  });
  if (existing) return { recorded: false, reason: "DUPLICATE" };

  const event = await prisma.conversionEvent.create({
    data: {
      organizationId,
      businessBrainId: brain.id,
      sourceKey: input.sourceKey,
      conversionId: input.conversionId,
      eventType: input.eventType,
      value: input.value ?? null,
      source: input.source ?? null,
      occurredAt: input.occurredAt ? new Date(input.occurredAt) : new Date(),
      adCampaignId: input.adCampaignId ?? null,
      adCreativeId: input.adCreativeId ?? null,
      adAccountId: input.adAccountId ?? null,
      metadata: input.metadata ? toJson(input.metadata) : undefined,
    },
  });
  return { recorded: true, event };
}

export async function computeAttributionReport(organizationId: string, opts: { halfLifeDays?: number } = {}): Promise<AttributionReport> {
  const conversions = await prisma.conversionEvent.findMany({
    where: { organizationId, eventType: "PURCHASE", value: { gt: 0 } },
    orderBy: { occurredAt: "desc" },
    take: 2000,
  });
  const touches = await prisma.conversionEvent.findMany({
    where: { organizationId },
    orderBy: { occurredAt: "asc" },
    take: 10000,
  });
  return computeAttribution(
    conversions.map((c) => ({
      conversionId: c.conversionId,
      sourceKey: c.sourceKey,
      occurredAt: c.occurredAt,
      eventType: c.eventType,
      value: c.value ?? 0,
    })),
    touches.map((t) => ({
      conversionId: t.conversionId,
      sourceKey: t.sourceKey,
      occurredAt: t.occurredAt,
      eventType: t.eventType,
    })),
    { halfLifeDays: opts.halfLifeDays ?? 7 },
  );
}