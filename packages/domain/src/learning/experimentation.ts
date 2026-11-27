// ─── Feature 56: AI experimentation engine ───────────────────────────────────
// Pure formulation of a hypothesis → experiment plan (duration, metric,
// variants, success criterion) from the user's stated goal + the marketing
// memory. The route persists it on the Experiment row and later PATCHes in the
// result. Deterministic guidance so the same goal always yields the same plan.

import type { MemoryPromotion } from "./memory";
import type { LearningFinding } from "./learning";

export interface ExperimentFormulationInput {
  /** User goal, e.g. "Reduce CPA" / "Grow revenue" / "More leads". */
  goal: string;
  metric?: string;
  productName?: string | null;
  platform?: string | null;
  memory: MemoryPromotion[];
  learnings: LearningFinding[];
}

export interface ExperimentVariant {
  key: string;
  label: string;
  guidance: string;
}

export interface ExperimentPlan {
  hypothesis: string;
  metric: string;
  durationDays: number;
  variants: ExperimentVariant[];
  successCriterion: string;
  contentGuidance: string[];
}

export function inferMetricFromGoal(goal: string): string {
  const g = goal.toLowerCase();
  if (/cpa|cost per|acquisition|cost per purchase/.test(g)) return "CPA";
  if (/revenue|roas|profit|sales/.test(g)) return "REVENUE";
  if (/ctr|click|open rate/.test(g)) return "CTR";
  if (/convert|lead/.test(g)) return "CONVERSION_RATE";
  return "CONVERSION_RATE";
}

export function inferDurationForMetric(metric: string): number {
  return metric === "REVENUE" || metric === "CPA" ? 14 : 7;
}

const FIRST_WORD = (s: string) => (s.length ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** Strip leading verbs like "Reuse ..." into a plain condition phrase. */
const PLAIN = (s: string) => s.replace(/^reuse |^stay in the |^target the /i, "").replace(/[.!]+$/g, "");

export function formulateExperiment(input: ExperimentFormulationInput): ExperimentPlan {
  const goal = input.goal.trim() || "Improve campaign performance";
  const metric = (input.metric?.toUpperCase() ?? inferMetricFromGoal(goal)).toUpperCase();
  const durationDays = inferDurationForMetric(metric);

  const hook = input.memory.find((m) => m.elementType === "HOOK")?.value ?? null;
  const format = input.memory.find((m) => m.elementType === "FORMAT")?.value ?? null;
  const platform = input.platform ?? input.memory.find((m) => m.elementType === "PLATFORM")?.value ?? null;
  const audience = input.memory.find((m) => m.elementType === "AUDIENCE")?.value ?? null;

  const contentGuidance: string[] = [];
  if (hook) contentGuidance.push(`Reuse the proven hook: "${hook}".`);
  if (format) contentGuidance.push(`Stay in the "${format}" format — it converts.`);
  if (audience) contentGuidance.push(`Target the "${audience}" audience segment.`);
  if (contentGuidance.length === 0) {
    contentGuidance.push("Test a fresh angle against the current control.");
  }

  const evidenceLine =
    input.learnings.length > 0
      ? `account learning: ${input.learnings[0].finding}`
      : "recent performance history still accumulating";

  const variants: ExperimentVariant[] = [
    {
      key: "A",
      label: "Control",
      guidance: `Run the current best ${platform ?? "creative"} unchanged.`,
    },
    {
      key: "B",
      label: "Hook-variant" + (hook ? " (proven hook)" : ""),
      guidance: hook ? `Variation built around the proven hook "${hook}" with new visuals.` : "New headline with a sharper benefit.",
    },
    {
      key: "C",
      label: "Audience-shift" + (audience ? ` (${audience})` : ""),
      guidance: audience ? `Same creative, retargeted to "${audience}".` : "Same creative, narrower interest targeting.",
    },
    {
      key: "D",
      label: "Format-test" + (format ? ` (${format})` : ""),
      guidance: format ? `Convert the angle into the "${format}" format.` : "Test a different ad format entirely.",
    },
  ];

  return {
    hypothesis: FIRST_WORD(PLAIN(contentGuidance[0]))
      ? `${FIRST_WORD(PLAIN(contentGuidance[0]))} → ${metric} improves by ≥10% vs control (evidence: ${evidenceLine}).`
      : `${metric} improves by ≥10% vs control (evidence: ${evidenceLine}).`,
    metric,
    durationDays,
    variants,
    successCriterion: `Winner is the variant with the best ${metric} after ${durationDays} days; a variant wins only if it beats control by ≥10% with a statistically-reasonable sample window.`,
    contentGuidance,
  };
}