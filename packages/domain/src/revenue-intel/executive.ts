// Features 80 + 86: Executive Brief. Collapses the health score, forecast,
// product ranking, and pipeline into one "What should I do next?" answer with
// prioritized, evidence-backed actions.

import type { HealthDimensionKey, HealthResult } from "./health";
import type { ProductIntel } from "./economics";
import type { ForecastRange } from "./forecasting";

export interface NextAction {
  priority: "URGENT" | "HIGH" | "MEDIUM" | "LOW";
  dimension: HealthDimensionKey | "forecast";
  title: string;
  detail: string;
  link: string;
}

const DIMENSION_ACTIONS: Record<HealthDimensionKey, { title: string; detail: string; link: string; priority: NextAction["priority"] }> = {
  revenue_momentum: {
    title: "Reinvest in what is driving revenue",
    detail: "Revenue is the weakest dimension — protect the winning campaigns and shift budget toward the segments that grew.",
    link: "/analytics",
    priority: "HIGH",
  },
  ads_efficiency: {
    title: "Fix underperforming ad spend",
    detail: "ROAS is below the 3x target. Pause campaigns with ROAS under 1.5x and reallocate toward the research-backed creative angles.",
    link: "/ads",
    priority: "URGENT",
  },
  conversion_rate: {
    title: "Improve lead-to-customer conversion",
    detail: "Few leads are converting. Tighten the landing page CTA, shorten the funnel, and follow up with hot leads in this window.",
    link: "/leads",
    priority: "HIGH",
  },
  lead_velocity: {
    title: "Restart lead flow",
    detail: "New leads are slowing. Launch the next lead magnet or campaign and lean on the platform that delivered the most leads.",
    link: "/leads",
    priority: "URGENT",
  },
  product_breadth: {
    title: "Promote underperforming products",
    detail: "A narrow set of products is generating revenue. Bundles and category promos spread exposure across the catalog.",
    link: "/offers",
    priority: "MEDIUM",
  },
  unit_economics: {
    title: "Defend product margins",
    detail: "Average contribution margin is under the 40% target. Re-negotiate COGS before running aggressive discounts.",
    link: "/pricing",
    priority: "HIGH",
  },
  pipeline: {
    title: "Close the weighted pipeline",
    detail: "Pipeline is thin relative to monthly revenue. Follow up on the highest-probability deals this week.",
    link: "/leads",
    priority: "MEDIUM",
  },
  engagement: {
    title: "Raise creative engagement",
    detail: "CTR is under the 1% bar — test fresh hooks and creative formats against the winning evidence in the intelligence engine.",
    link: "/intelligence",
    priority: "MEDIUM",
  },
};

export interface ExecBriefInput {
  health: HealthResult;
  forecast: ForecastRange;
  topProducts: ProductIntel[];
  pipelineValue: number;
}

export function nextActions(input: ExecBriefInput): NextAction[] {
  const actions: NextAction[] = [];

  if (input.health.weakest) {
    const a = DIMENSION_ACTIONS[input.health.weakest];
    actions.push({ priority: a.priority, dimension: input.health.weakest, title: a.title, detail: a.detail, link: a.link });
  }

  // Second-weakest dimension below 50 also gets attention.
  const below = [...input.health.dimensions]
    .filter((d) => d.score < 50 && d.key !== input.health.weakest)
    .sort((a, b) => a.score - b.score);
  if (below[0]) {
    const a = DIMENSION_ACTIONS[below[0].key];
    actions.push({ priority: "MEDIUM", dimension: below[0].key, title: a.title, detail: a.detail, link: a.link });
  }

  // Forecast gap: if the optimistic band materially exceeds today, scale.
  if (input.forecast.expected > 0 && input.forecast.optimistic > input.forecast.expected * 1.2) {
    actions.push({
      priority: "LOW",
      dimension: "forecast",
      title: "Scale the winning mix",
      detail: `The forecast range is wide (${fmt(input.forecast.conservative)}..${fmt(input.forecast.optimistic)}). Scale increments to lock in the optimistic case while holding the floor.`,
      link: "/exec",
    });
  }

  // Margin leaders deserve more budget.
  const leader = input.topProducts[0];
  if (leader && leader.contributionProfit > 0 && leader.efficiencyScore >= 0.6) {
    actions.push({
      priority: "LOW",
      dimension: "revenue_momentum",
      title: `Push the margin leader: "${leader.name}"`,
      detail: `Top contributor with $${leader.contributionProfit.toFixed(0)} contribution and a ${Math.round(leader.efficiencyScore * 100)}% efficiency score — increase promotion spend behind it.`,
      link: "/business-brain/products",
    });
  }

  return actions;
}

/** One-line verdict plus the ordered action list — the executive summary. */
export function buildExecBrief(input: ExecBriefInput): {
  verdict: string;
  verdictTone: "positive" | "neutral" | "warning";
  nextActions: NextAction[];
} {
  const tone =
    input.health.composite >= 65 ? "positive" : input.health.composite >= 50 ? "neutral" : "warning";
  const verdict = `${input.health.rating} health (${input.health.composite}/100) · next period ${fmt(input.forecast.expected)} (${fmt(input.forecast.conservative)}–${fmt(input.forecast.optimistic)}) · pipeline ${fmt(input.pipelineValue)}`;
  return { verdict, verdictTone: tone, nextActions: nextActions(input) };
}

function fmt(v: number): string {
  return v >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${v.toFixed(0)}`;
}