import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import {
  StrategyError,
  StrategyRequestSchema,
  runStrategy,
  ASSUMPTION_BLUEPRINTS,
  toleranceBand,
  type StrategyEvidence,
  type StrategyEvidenceLayers,
} from "@ai-marketing-os/domain";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { getMeteredGateway, toProviderErrorResponse } from "@/server/ai/ai-gateway";

const ExtendedBodySchema = StrategyRequestSchema.extend({
  basedOnPlanId: z.string().trim().min(1).max(64).optional(),
  regenerateReason: z.string().trim().min(1).max(64).optional(),
});

// POST /api/strategy — generate the complete marketing strategy
// Body: { organizationId? }
//
// Evidence-first synthesis: brain + approved positioning + approved brand book
// + personas + latest research reports + latest audit + marketing history.
// Warn-but-proceed: missing prerequisites are recorded as warnings on the
// row and passed to the LLM, not hard blockers.
//
// GET /api/strategy — latest strategies (approved first, then drafts).

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = ExtendedBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const basedOnPlanId = parsed.data.basedOnPlanId ?? null;
  const regenerateReason = parsed.data.regenerateReason ?? "user_clicked";

  try {
    const organizationId = await resolveOrganizationId(req);
    if (!organizationId) {
      return NextResponse.json(
        { error: "Organization required (x-organization-id header or organizationId in body)" },
        { status: 403 },
      );
    }

    const brain = await getBusinessBrain(organizationId);
    if (!brain) return brainMissingResponse();

    if (!hasLLMProviderConfigured()) {
      return NextResponse.json(
        { error: "LLM_NOT_CONFIGURED", message: "AI not configured — set GEMINI_API_KEY" },
        { status: 503 },
      );
    }

  // ─── Regenerate idempotency: a fresh DRAFT (<30min, same lineage) is reused
  const recentDraft = await prisma.marketingStrategy.findFirst({
    where: {
      organizationId,
      status: "DRAFT",
      parentStrategyId: basedOnPlanId,
      createdAt: { gte: new Date(Date.now() - 30 * 60 * 1000) },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, planVersion: true },
  });
  if (recentDraft) {
    return NextResponse.json(
      { strategyId: recentDraft.id, planVersion: recentDraft.planVersion, cached: true },
      { status: 200 },
    );
  }

  const lastVersion = await prisma.marketingStrategy.aggregate({
    where: { organizationId },
    _max: { planVersion: true },
  });
  const nextVersion = (lastVersion._max.planVersion ?? 0) + 1;

  // ─── Gather every evidence layer (latest of each, tenant-scoped) ───────────
  const brainWithRelations = await prisma.businessBrain.findFirst({
    where: { organizationId },
    include: {
      products: { select: { name: true, description: true, price: true } },
      audiences: { select: { name: true, description: true } },
    },
  });

  const [positioning, brandBook, personas, latestAudit, history] = await Promise.all([
    prisma.positioning.findFirst({
      where: { organizationId, status: "APPROVED" },
      orderBy: { approvedAt: "desc" },
      select: { id: true, uvp: true, statement: true, taglines: true, differentiators: true, brandPromise: true },
    }),
    prisma.brandBook.findFirst({
      where: { organizationId, status: "APPROVED" },
      orderBy: { approvedAt: "desc" },
      select: { id: true, voice: true, tone: true, visualDirection: true, dos: true, donts: true },
    }),
    prisma.customerPersona.findMany({
      where: { organizationId, status: "COMPLETED" },
      orderBy: { createdAt: "desc" },
      take: 6,
      select: { id: true, name: true, ageRange: true, pains: true, goals: true, objections: true, platforms: true, buyingBehavior: true },
    }),
    prisma.marketingAudit.findFirst({
      where: { organizationId },
      orderBy: { generatedAt: "desc" },
      select: { id: true, scores: true, biggestOpportunity: true, summary: true },
    }),
    prisma.marketingHistory.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: 6,
      select: { id: true, type: true, title: true, metrics: true },
    }),
  ]);

  // Latest COMPLETED report per type (each feeds a different strategy angle).
  const reportTypes = ["CUSTOMER", "MARKET", "TREND", "SEO", "COMPETITOR"] as const;
  const reports = await Promise.all(
    reportTypes.map((type) =>
      prisma.marketReport.findFirst({
        where: { organizationId, type, status: "COMPLETED" },
        orderBy: { generatedAt: "desc" },
        select: { id: true, content: true },
      }),
    ),
  );
  const [customerReport, marketReport, trendReport, seoReport, competitorReport] = reports;

  // ─── Warn-but-proceed prerequisites ────────────────────────────────────────
  const warnings: string[] = [];
  if (!positioning) {
    warnings.push("No approved positioning yet — the strategy leads with the brain's facts instead of a reviewed UVP. Approve a positioning on the Positioning page for a stronger core.");
  }
  if (!brandBook) {
    warnings.push("No approved brand book yet — voice/tone defaults to the brain's description.");
  }
  if (personas.length === 0) {
    warnings.push("No personas generated yet — audience targeting is inferred from audience records only. Generate personas for sharper targeting.");
  }
  if (!latestAudit) {
    warnings.push("No website audit yet — website scores are not part of this strategy. Run the Website Scanner for the full picture.");
  }
  if (reports.every((r) => r === null)) {
    warnings.push("No research reports yet — market sizing and channel demand come from general knowledge, not your market. Run Market Research first for evidence-grounded recommendations.");
  }
  if (history.length === 0) {
    warnings.push("No marketing history recorded yet — budget and channel choices rely on research rather than your own past performance (clicks, cost per click, return).");
  }

  const evidence: StrategyEvidence = {
    brainFacts: [brain.businessName, brain.industry].filter((f) => f.trim().length > 0),
    positioningId: positioning?.id,
    brandBookId: brandBook?.id,
    personaIds: personas.map((p) => p.id),
    reportIds: reports.filter((r) => r !== null).map((r) => r!.id),
    auditIds: latestAudit ? [latestAudit.id] : [],
    historyIds: history.map((h) => h.id),
  };

  const layers: StrategyEvidenceLayers = {
    brain: brainWithRelations,
    positioning: positioning ?? undefined,
    brandBook: brandBook ?? undefined,
    personas,
    customerReport: customerReport?.content ?? undefined,
    marketReport: marketReport?.content ?? undefined,
    trendReport: trendReport?.content ?? undefined,
    seoReport: seoReport?.content ?? undefined,
    competitorReport: competitorReport?.content ?? undefined,
    audit: latestAudit ?? undefined,
    history,
    warnings,
  };

  // Full tier + metering: the strategy is the highest-value synthesis in the
  // product — quality over cost. Recorded in AiUsage like every other call.
  //
  // maxTokens: 9 nested sections, several with arrays. Measured output already
  // reached ~4,800 tokens, uncomfortably close to the 8192 gateway default.
  let gateway: ReturnType<typeof getMeteredGateway>;
  try {
    gateway = getMeteredGateway({
      organizationId,
      feature: "strategy",
      step: "generate",
      maxTokens: 16384,
    });
  } catch (error) {
    return toProviderErrorResponse(error, {
      code: "STRATEGY_FAILED",
      fallbackMessage: "Strategy generation failed",
    });
  }

    const result = await runStrategy({
      layers,
      // Full tier first (quality synthesis). On a quota-blocked full tier the
      // strategy degrades to the lite model rather than failing entirely —
      // a lite-tier strategy beats no strategy, and the meter records which
      // model actually ran.
      generateStructuredOutput: async (prompt, schema) => {
        try {
          return await gateway.generateStructuredOutput(prompt, schema);
        } catch (error) {
          if (error instanceof Error && /429|quota/i.test(error.message)) {
            console.warn(
              "[strategy] full tier quota exceeded — degrading to lite tier",
            );
            const liteGateway = getMeteredGateway({
              organizationId,
              feature: "strategy",
              step: "generate-lite-fallback",
              maxTokens: 16384,
              lite: true,
            });
            return liteGateway.generateStructuredOutput(prompt, schema);
          }
          throw error;
        }
      },
    });

    const row = await prisma.marketingStrategy.create({
      data: {
        organizationId,
        businessBrainId: brain.id,
        status: "DRAFT",
        objective: result.strategy.objective as unknown as Prisma.InputJsonValue,
        audience: result.strategy.audience as unknown as Prisma.InputJsonValue,
        positioning: result.strategy.positioning as unknown as Prisma.InputJsonValue,
        offer: result.strategy.offer as unknown as Prisma.InputJsonValue,
        channels: result.strategy.channels as unknown as Prisma.InputJsonValue,
        contentPillars: result.strategy.contentPillars as unknown as Prisma.InputJsonValue,
        campaigns: result.strategy.campaigns as unknown as Prisma.InputJsonValue,
        budget: result.strategy.budget as unknown as Prisma.InputJsonValue,
        kpis: result.strategy.kpis as unknown as Prisma.InputJsonValue,
        warnings: result.warnings as unknown as Prisma.InputJsonValue,
        evidence: evidence as unknown as Prisma.InputJsonValue,
        planVersion: nextVersion,
        parentStrategyId: basedOnPlanId,
        regenerateReason,
        generationStatus: "READY",
      },
      select: { id: true },
    });

    // ─── Emit assumption + evidence rows (the plan's dependency graph) ──
    await emitPlanDependencies(organizationId, brain.id, row.id, {
      positioningId: positioning?.id,
      reportIds: reports.filter((r) => r !== null).map((r) => r!.id),
    });

    return NextResponse.json(
      {
        strategyId: row.id,
        planVersion: nextVersion,
        strategy: result.strategy,
        warnings: result.warnings,
        evidence,
      },
      { status: 200 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Strategy generation failed";
    if (!(error instanceof StrategyError)) {
      console.error("[strategy] generation failed:", message);
    }
    // Prisma DB errors (P1001 unreachable, P1000 auth, P1017 closed, P2021
    // missing table, P2022 missing column) are infra, not provider faults —
    // surface as 503 retryable instead of a raw 500.
    const code =
      error && typeof error === "object" && "code" in error
        ? String((error as { code?: unknown }).code)
        : "";
    if (/^P(1001|1000|1002|1017|2021|2022|2037)$/.test(code) || /can't reach database|connection/i.test(message)) {
      return NextResponse.json(
        {
          error: "STRATEGY_DB_UNAVAILABLE",
          message: "Database is temporarily unreachable. Retry in a few seconds.",
          retryable: true,
          detail: message.slice(0, 500),
        },
        { status: 503 },
      );
    }
    return toProviderErrorResponse(error, {
      code: "STRATEGY_FAILED",
      fallbackMessage: "Strategy generation failed",
    });
  }
}

// Emit the plan's dependency graph: one PlanAssumption per blueprint with a
// live baseline, plus Evidence rows for positioning + reports.
async function emitPlanDependencies(
  organizationId: string,
  businessBrainId: string,
  strategyId: string,
  refs: { positioningId?: string; reportIds: string[] },
): Promise<void> {
  try {
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [adDaily, leadTotal, _qualifiedTotal, customerTotal, revenueAgg] = await Promise.all([
      prisma.adCampaignDaily.aggregate({
        where: { organizationId, forDate: { gte: since } },
        _sum: { impressions: true, clicks: true, spend: true },
      }),
      prisma.lead.count({ where: { organizationId, createdAt: { gte: since } } }),
      prisma.lead.count({
        where: { organizationId, createdAt: { gte: since }, OR: [{ status: "QUALIFIED" }, { score: "HOT" }] },
      }),
      prisma.customer.count({ where: { organizationId, createdAt: { gte: since } } }),
      prisma.revenue.aggregate({ where: { organizationId, createdAt: { gte: since } }, _sum: { amount: true } }),
    ]);
    const impressions = adDaily._sum.impressions ?? 0;
    const clicks = adDaily._sum.clicks ?? 0;
    const spend = adDaily._sum.spend ?? 0;
    const revenue = revenueAgg._sum.amount ?? 0;
    const baselines: Record<string, number | null> = {
      "ctr-stable": impressions > 0 ? clicks / impressions : null,
      "lead-cvr": clicks > 0 ? leadTotal / clicks : null,
      aov: customerTotal > 0 && revenue > 0 ? revenue / customerTotal : null,
      "cac-payback": customerTotal > 0 && spend > 0 ? spend / customerTotal : null,
    };

    const evidenceIds: string[] = [];
    if (refs.positioningId) {
      const e = await prisma.evidence.create({
        data: {
          organizationId,
          businessBrainId,
          source: "APPROVED_DOCUMENT",
          sourceId: refs.positioningId,
          sourceType: "positioning",
          excerpt: "Approved positioning — plan expresses this UVP",
          scope: "business",
        },
        select: { id: true },
      }).catch(() => null);
      if (e) evidenceIds.push(e.id);
    }
    for (const reportId of refs.reportIds.slice(0, 5)) {
      const e = await prisma.evidence.create({
        data: {
          organizationId,
          businessBrainId,
          source: "LLM_ANALYSIS",
          sourceId: reportId,
          sourceType: "market_report",
          excerpt: "Completed research report grounding the plan",
          scope: "business",
        },
        select: { id: true },
      }).catch(() => null);
      if (e) evidenceIds.push(e.id);
    }

    for (const bp of ASSUMPTION_BLUEPRINTS) {
      const baseline = baselines[bp.key] ?? null;
      const band = baseline !== null ? toleranceBand(baseline, bp.tolerancePct) : { min: null, max: null };
      await prisma.planAssumption.upsert({
        where: { organizationId_strategyId_key: { organizationId, strategyId, key: bp.key } },
        create: {
          organizationId,
          businessBrainId,
          strategyId,
          key: bp.key,
          label: bp.label(baseline),
          category: bp.category,
          currentValue: baseline,
          unit: bp.unit,
          baselineValue: baseline,
          baselineWindow: "30d",
          minValue: band.min,
          maxValue: band.max,
          tolerancePct: bp.tolerancePct,
          evidenceIds,
          sourceType: "ANALYTICS",
          epistemic: "predicted",
          severity: bp.severity,
          impactIfBroken: bp.detail,
          createdByAgent: "StrategyAgent",
        },
        update: {
          label: bp.label(baseline),
          currentValue: baseline,
          baselineValue: baseline,
          minValue: band.min,
          maxValue: band.max,
          state: "HOLDING",
          lastCheckedAt: new Date(),
        },
      }).catch(() => {});
    }

    await prisma.marketingStrategy.update({
      where: { id: strategyId },
      data: { evidenceCount: evidenceIds.length + refs.reportIds.length + (refs.positioningId ? 1 : 0) },
    }).catch(() => {});
  } catch {
    // Dependency emission is best-effort — the plan itself already exists.
  }
}

export async function GET(req: NextRequest) {
  try {
    const organizationId = await resolveOrganizationId(req);
    if (!organizationId) {
      return NextResponse.json(
        { error: "Organization required (x-organization-id header or organizationId in body)" },
        { status: 403 },
      );
    }

    const strategies = await prisma.marketingStrategy.findMany({
      where: { organizationId },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      take: 10,
      select: {
        id: true,
        status: true,
        objective: true,
        channels: true,
        contentPillars: true,
        warnings: true,
        approvedAt: true,
        createdAt: true,
      },
    });

    return NextResponse.json({ strategies }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to list strategies";
    console.error("[strategy] GET failed:", message);
    return NextResponse.json(
      { error: "STRATEGY_LIST_FAILED", message: "Could not load strategies. Retry in a few seconds.", retryable: true },
      { status: 503 },
    );
  }
}
