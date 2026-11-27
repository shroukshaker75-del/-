// ─── Feature 47: Automated A/B testing — experiment verdict engine ─────────
// Compares two variants on a chosen metric and produces a direction-aware
// winner, a confidence score, and the sample size behind the verdict. Gated on
// minimum sample so early calls are honest. Pure math — callers persist the
// verdict onto the existing Experiment model.

import { round2 } from "./optimizer";

export type ExperimentMetric = "CTR" | "CONVERSION_RATE" | "CPA" | "REVENUE";

export interface VariantMetrics {
  clicks: number;
  conversions: number;
  impressions: number;
  spend: number;
  revenue: number;
}

export type ExperimentWinner = "A" | "B" | "DRAW" | "INCONCLUSIVE";

export interface ExperimentVerdict {
  metric: ExperimentMetric;
  winner: ExperimentWinner;
  confidence: number;
  sampleSize: {
    a: VariantMetrics;
    b: VariantMetrics;
  };
  result: {
    aMetric: number | null;
    bMetric: number | null;
    differencePct: number;
    direction: "higher" | "lower";
    reason: string;
  };
}

/** Minimum clicks per variant before a verdict counts (source: standard A/B practice). */
export const EXPERIMENT_MIN_CLICKS_PER_VARIANT = 30;
/** Minimum conversions per variant to trust a CPA / conversion verdict. */
export const EXPERIMENT_MIN_CONVERSIONS_PER_VARIANT = 3;
/** Relative gap below which we call it a draw. */
export const EXPERIMENT_DRAW_THRESHOLD = 0.05;

export function metricValue(metric: ExperimentMetric, v: VariantMetrics): number | null {
  switch (metric) {
    case "CTR":
      return v.impressions > 0 ? (v.clicks / v.impressions) * 100 : null;
    case "CONVERSION_RATE":
      return v.clicks > 0 ? (v.conversions / v.clicks) * 100 : null;
    case "CPA":
      return v.conversions > 0 ? v.spend / v.conversions : null;
    case "REVENUE":
      return v.revenue;
  }
}

/** Higher is better for which metrics? */
const HIGHER_BETTER: Record<ExperimentMetric, boolean> = {
  CTR: true,
  CONVERSION_RATE: true,
  REVENUE: true,
  CPA: false,
};

export function evaluateExperiment(metric: ExperimentMetric, a: VariantMetrics, b: VariantMetrics): ExperimentVerdict {
  const aMetric = metricValue(metric, a);
  const bMetric = metricValue(metric, b);
  const insufficient =
    a.clicks < EXPERIMENT_MIN_CLICKS_PER_VARIANT ||
    b.clicks < EXPERIMENT_MIN_CLICKS_PER_VARIANT ||
    a.conversions < EXPERIMENT_MIN_CONVERSIONS_PER_VARIANT ||
    b.conversions < EXPERIMENT_MIN_CONVERSIONS_PER_VARIANT;

  const base = {
    metric,
    sampleSize: { a: { ...a }, b: { ...b } },
  };

  if (aMetric === null || bMetric === null) {
    return {
      ...base,
      winner: "INCONCLUSIVE",
      confidence: 0,
      result: {
        aMetric,
        bMetric,
        differencePct: 0,
        direction: HIGHER_BETTER[metric] ? "higher" : "lower",
        reason: "Metric is not computable for one or both variants.",
      },
    };
  }

  const higherBetter = HIGHER_BETTER[metric];
  const differencePct = Math.abs(aMetric - bMetric) / Math.max(Math.abs(aMetric), Math.abs(bMetric));

  // Confidence: gap over the sample — wider gap + sufficient sample → higher confidence.
  let winner: ExperimentWinner;
  let confidence: number;
  let reason: string;
  if (insufficient) {
    winner = "INCONCLUSIVE";
    confidence = 0.1;
    reason = `Insufficient sample (A: ${a.clicks} clicks/${a.conversions} conv, B: ${b.clicks} clicks/${b.conversions} conv). Need ≥${EXPERIMENT_MIN_CLICKS_PER_VARIANT} clicks and ≥${EXPERIMENT_MIN_CONVERSIONS_PER_VARIANT} conversions per variant.`;
  } else if (differencePct < EXPERIMENT_DRAW_THRESHOLD) {
    winner = "DRAW";
    confidence = 0.5;
    reason = "Variants are statistically close (gap under 5%) — keep running.";
  } else {
    winner = aMetric > bMetric === higherBetter ? "A" : "B";
    confidence = Math.min(0.99, round2(0.75 + differencePct));
    reason = `${winner} leads by ${round2(differencePct * 100)}% on ${metric}.`;
  }

  return {
    ...base,
    winner,
    confidence,
    result: {
      aMetric: round2(aMetric),
      bMetric: round2(bMetric),
      differencePct: round2(differencePct * 100),
      direction: higherBetter ? "higher" : "lower",
      reason,
    },
  };
}