// ─── Marketing Plan workflow helpers (web layer) ───────────────────────────
// Role gating, evidence rollup, and confidence refresh shared by plan routes.
// Auth is header-based (x-organization-id, optional x-organization-role);
// single-user workspaces default to OWNER (forgiving MVP, strict types).

import { prisma } from "@ai-marketing-os/db";
import {
  classifyEpistemic,
  computeConfidence,
  computePlanConfidence,
  evidenceCompleteness,
  tierForRecommendation,
} from "@ai-marketing-os/domain";

export function callerRole(req: { headers: { get(n: string): string | null } }): string {
  const r = req.headers.get("x-organization-role");
  if (r && r.trim().length > 0) return r.trim().toUpperCase();
  return "OWNER";
}

export async function resolveCallerRole(
  req: { headers: { get(n: string): string | null } },
  organizationId: string,
): Promise<string> {
  const header = req.headers.get("x-organization-role");
  if (header && header.trim().length > 0) return header.trim().toUpperCase();
  // Fall back to the org's first membership; solo workspaces resolve to OWNER.
  const membership = await prisma.userOrganization.findFirst({
    where: { organizationId },
    orderBy: { createdAt: "asc" },
    select: { role: true },
  });
  return membership?.role ?? "OWNER";
}

/** Distinct evidence count for a strategy: evidence rows + linked report ids. */
export async function refreshStrategyEvidence(
  organizationId: string,
  strategyId: string,
  extraReportIds: string[] = [],
): Promise<number> {
  const [recs, evidenceRows] = await Promise.all([
    prisma.recommendation.findMany({
      where: { organizationId, strategyId },
      select: { evidenceIds: true },
    }),
    prisma.evidence.count({ where: { organizationId } }),
  ]);
  const ids = new Set<string>(extraReportIds);
  for (const r of recs) for (const id of r.evidenceIds) ids.add(id);
  const count = ids.size + evidenceRows;
  await prisma.marketingStrategy.update({
    where: { id: strategyId },
    data: { evidenceCount: count },
  }).catch(() => {});
  return count;
}

interface ScoredRec {
  id: string;
  category: string;
  tier: string;
  source: string;
}

/** Score one recommendation + persist confidence/epistemic. Returns blended value. */
export async function scoreRecommendation(
  rec: ScoredRec & { id: string },
  opts: { llmRaw?: number; evidenceSources?: string[] } = {},
): Promise<number> {
  const tier = tierForRecommendation({ category: rec.category, tier: rec.tier });
  void tier;
  const sources = opts.evidenceSources ?? [];
  const epistemic = classifyEpistemic(sources.map((s) => ({ source: s })));
  const completeness = evidenceCompleteness(rec.category, sources);
  // Calibration factor: learned per agent+task, default 1.0 until data exists.
  const calibration = await prisma.agentCalibration.findFirst({
    where: { agentName: "StrategyAgent", taskType: rec.category },
    select: { calibrationFactor: true },
  }).catch(() => null);
  const blended = computeConfidence({
    llmRaw: opts.llmRaw ?? 0.7,
    evidenceCompleteness: completeness,
    calibrationFactor: calibration?.calibrationFactor ?? 1.0,
  });
  await prisma.recommendation.update({
    where: { id: rec.id },
    data: {
      epistemic,
      confidence: blended.value,
      confidenceBreakdown: {
        llmRaw: blended.llmRaw,
        evidenceCompleteness: blended.evidenceCompleteness,
        calibrationFactor: blended.calibrationFactor,
      } as unknown as import("@ai-marketing-os/db").Prisma.InputJsonValue,
    },
  }).catch(() => {});
  return blended.value;
}

/** Recompute + persist plan-level confidence from open recs + assumption states. */
export async function refreshPlanConfidence(
  organizationId: string,
  strategyId: string,
): Promise<number> {
  const [recs, assumptions] = await Promise.all([
    prisma.recommendation.findMany({
      where: { organizationId, strategyId, status: { in: ["OPEN", "ACKNOWLEDGED"] } },
      select: { confidence: true, tier: true },
    }),
    prisma.planAssumption.findMany({
      where: { organizationId, strategyId },
      select: { state: true },
    }).catch(() => [] as Array<{ state: string }>),
  ]);
  const value = computePlanConfidence(
    recs.map((r) => ({ confidence: r.confidence, tier: r.tier })),
    assumptions.filter((a) => a.state === "BROKEN").length,
    assumptions.filter((a) => a.state === "AT_RISK").length,
  );
  await prisma.marketingStrategy.update({
    where: { id: strategyId },
    data: { confidenceScore: value },
  }).catch(() => {});
  return value;
}
