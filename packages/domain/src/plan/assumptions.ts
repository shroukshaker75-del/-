// ─── Assumption blueprints + evaluation ────────────────────────────────────
// The Strategy Agent emits one row per blueprint at generation time; the
// nightly job re-computes current values and transitions state.

export interface AssumptionBlueprint {
  key: string;
  label: (current: number | null) => string;
  detail: string;
  category: string;
  unit: string;
  severity: string;
  tolerancePct: number | null;
}

export const ASSUMPTION_BLUEPRINTS: AssumptionBlueprint[] = [
  {
    key: "ctr-stable",
    label: (v) => (v !== null ? `Paid CTR holds near ${(v * 100).toFixed(1)}%` : "Paid CTR baseline not yet established"),
    detail: "If CTR drops >30% week-over-week, creative fatigue or saturation is likely.",
    category: "COST_STABILITY",
    unit: "ratio",
    severity: "IMPORTANT",
    tolerancePct: 30,
  },
  {
    key: "lead-cvr",
    label: (v) => (v !== null ? `Click → lead holds near ${(v * 100).toFixed(1)}%` : "Click → lead rate unknown (no click volume yet)"),
    detail: "If CVR drops below 70% of baseline, check landing page + offer match.",
    category: "METRIC_STABILITY",
    unit: "ratio",
    severity: "CRITICAL",
    tolerancePct: 30,
  },
  {
    key: "aov",
    label: (v) => (v !== null ? `AOV remains near $${v.toFixed(0)}` : "AOV unknown (no revenue attributed yet)"),
    detail: "If product mix shifts, profit projections need a recalc.",
    category: "METRIC_STABILITY",
    unit: "USD",
    severity: "IMPORTANT",
    tolerancePct: 20,
  },
  {
    key: "cac-payback",
    label: (v) => (v !== null ? `CAC $${v.toFixed(2)} stays below AOV` : "CAC payback unknown (need spend + customers)"),
    detail: "If CAC exceeds contribution profit per order, pause scale-up.",
    category: "COST_STABILITY",
    unit: "USD",
    severity: "CRITICAL",
    tolerancePct: null,
  },
];

export type AssumptionEval = "HOLDING" | "AT_RISK" | "BROKEN";

/** Evaluate a current value against an optional [min, max] band. */
export function evaluateAssumption(
  current: number | null,
  min: number | null,
  max: number | null,
): AssumptionEval {
  if (current === null || min === null || max === null) return "HOLDING";
  if (current < min || current > max) return "BROKEN";
  const span = max - min;
  if (span > 0) {
    const margin = Math.min((current - min) / span, (max - current) / span);
    if (margin < 0.05) return "AT_RISK";
  }
  return "HOLDING";
}

export function toleranceBand(baseline: number, tolerancePct: number | null): {
  min: number | null;
  max: number | null;
} {
  if (tolerancePct === null) return { min: null, max: null };
  const t = tolerancePct / 100;
  return { min: baseline * (1 - t), max: baseline * (1 + t) };
}
