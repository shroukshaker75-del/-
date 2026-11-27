// ─── Confidence blend: LLM self-report + evidence completeness ─────────────
// ─── + historical calibration. Never show a raw LLM number. ────────────────

export const CONFIDENCE_THRESHOLDS = { high: 0.75, medium: 0.5 } as const;

export type ConfidenceBucket = "high" | "medium" | "low";

export function bucketizeConfidence(v: number): ConfidenceBucket {
  if (v >= CONFIDENCE_THRESHOLDS.high) return "high";
  if (v >= CONFIDENCE_THRESHOLDS.medium) return "medium";
  return "low";
}

/** Required evidence sources per recommendation category. */
export const EVIDENCE_REQUIREMENTS: Record<string, string[]> = {
  BUDGET: ["ANALYTICS_FACT", "AD_PLATFORM", "CRM_RECORD"],
  PERFORMANCE: ["ANALYTICS_FACT", "AD_PLATFORM"],
  CONTENT: ["AD_PLATFORM", "ANALYTICS_FACT"],
  AUDIENCE: ["CRM_RECORD", "ANALYTICS_FACT"],
  PROCESS: ["BUSINESS_BRAIN", "ANALYTICS_FACT"],
};

export function evidenceCompleteness(category: string, sources: string[]): number {
  const required = EVIDENCE_REQUIREMENTS[category] ?? EVIDENCE_REQUIREMENTS.PROCESS;
  if (required.length === 0) return 0.5;
  const present = new Set(sources);
  return required.filter((r) => present.has(r)).length / required.length;
}

export interface ConfidenceInputs {
  llmRaw: number;
  evidenceCompleteness: number;
  calibrationFactor: number;
}

export interface ConfidenceBreakdown extends ConfidenceInputs {
  value: number;
  bucket: ConfidenceBucket;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** 30/40/30 blend, clamped to [0.10, 0.95]. */
export function computeConfidence(inputs: ConfidenceInputs): ConfidenceBreakdown {
  const llmRaw = clamp(inputs.llmRaw, 0, 1);
  const completeness = clamp(inputs.evidenceCompleteness, 0, 1);
  const calibration = clamp(inputs.calibrationFactor, 0.5, 1.5);
  const base = llmRaw * 0.3 + completeness * 0.4 + 0.5 * 0.3;
  const value = clamp(base * calibration, 0.1, 0.95);
  return {
    llmRaw,
    evidenceCompleteness: completeness,
    calibrationFactor: calibration,
    value,
    bucket: bucketizeConfidence(value),
  };
}

/** Plan-level confidence: tier-weighted mean of open recs minus assumption penalties. */
export function computePlanConfidence(
  recs: Array<{ confidence: number | null; tier: string }>,
  brokenCount: number,
  atRiskCount: number,
): number {
  if (recs.length === 0) return 0.5;
  const weights: Record<string, number> = { draft: 0.5, publish: 0.8, restricted: 1.0, financial: 1.5 };
  let sum = 0;
  let total = 0;
  for (const r of recs) {
    const w = weights[r.tier] ?? 1.0;
    sum += (r.confidence ?? 0.5) * w;
    total += w;
  }
  return clamp(sum / total - brokenCount * 0.1 - atRiskCount * 0.03, 0.1, 0.95);
}
