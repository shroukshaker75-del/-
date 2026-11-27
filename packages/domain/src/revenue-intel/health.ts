// Feature 79: Marketing Health Score — eight weighted dimensions scored 0..100
// against simple, defensible targets, plus a composite and a human rating.
// Pure math so the score is reproducible from the same inputs.

export type HealthDimensionKey =
  | "revenue_momentum"
  | "ads_efficiency"
  | "conversion_rate"
  | "lead_velocity"
  | "product_breadth"
  | "unit_economics"
  | "pipeline"
  | "engagement";

export const HEALTH_DIMENSION_LABELS: Record<HealthDimensionKey, string> = {
  revenue_momentum: "Revenue momentum",
  ads_efficiency: "Ads efficiency (ROAS)",
  conversion_rate: "Conversion rate",
  lead_velocity: "Lead velocity",
  product_breadth: "Product breadth",
  unit_economics: "Unit economics",
  pipeline: "Pipeline health",
  engagement: "Engagement (CTR)",
};

export interface HealthInputs {
  revenueLast30: number;
  revenuePrev30: number;
  /** Revenue attributed to ads / ad spend for the window. */
  roas: number;
  leadCount: number;
  leadPrev: number;
  conversions: number;
  activeDeals: number;
  /** sum(deal.amount x deal.probability). */
  weightedPipeline: number;
  /** Average contribution margin across products, as a fraction 0..1. */
  averageMarginPct: number;
  productCount: number;
  productWithSales: number;
  /** Average click-through rate across creatives, as a fraction. */
  ctr: number;
}

export interface HealthDimension {
  key: HealthDimensionKey;
  label: string;
  score: number;
  note: string;
}

export interface HealthResult {
  dimensions: HealthDimension[];
  composite: number;
  rating: "EXCELLENT" | "GOOD" | "FAIR" | "WEAK" | "CRITICAL";
  weakest: HealthDimensionKey | null;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function growthPct(current: number, previous: number): number {
  if (previous <= 0) return current > 0 ? 1 : 0;
  return (current - previous) / previous;
}

const TARGET_ROAS = 3;
const TARGET_CONVERSION = 0.1;
const TARGET_MARGIN = 0.4;
const TARGET_CTR = 0.01;
const PIPELINE_MULT = 2; // healthy pipeline ≈ 2x trailing monthly revenue

export function scoreHealth(inputs: HealthInputs): HealthResult {
  const dims: HealthDimension[] = [];

  const revGrowth = growthPct(inputs.revenueLast30, inputs.revenuePrev30);
  dims.push(scoreDim("revenue_momentum", clamp(50 + revGrowth * 100, 0, 100),
    revGrowth >= 0 ? `Up ${Math.round(revGrowth * 100)}% vs prior period` : `Down ${Math.round(-revGrowth * 100)}% vs prior period`));

  dims.push(scoreDim("ads_efficiency", clamp((inputs.roas / TARGET_ROAS) * 100, 0, 100),
    `ROAS ${inputs.roas.toFixed(1)}x vs ${TARGET_ROAS}x target`));

  const conv = inputs.leadCount > 0 ? inputs.conversions / inputs.leadCount : 0;
  dims.push(scoreDim("conversion_rate", clamp((conv / TARGET_CONVERSION) * 100, 0, 100),
    `${Math.round(conv * 100)}% leads converted vs ${Math.round(TARGET_CONVERSION * 100)}% target`));

  const leadGrowth = growthPct(inputs.leadCount, inputs.leadPrev);
  dims.push(scoreDim("lead_velocity", clamp(50 + leadGrowth * 100, 0, 100),
    leadGrowth >= 0 ? `Leads up ${Math.round(leadGrowth * 100)}%` : `Leads down ${Math.round(-leadGrowth * 100)}%`));

  const breadth =
    inputs.productCount > 0
      ? clamp((inputs.productWithSales / inputs.productCount) * 70 + clamp(inputs.productCount / 5, 0, 1) * 30, 0, 100)
      : 0;
  dims.push(scoreDim("product_breadth", breadth,
    `${inputs.productWithSales}/${inputs.productCount} products selling`));

  dims.push(scoreDim("unit_economics", clamp((inputs.averageMarginPct / TARGET_MARGIN) * 100, 0, 100),
    `${Math.round(inputs.averageMarginPct * 100)}% avg margin vs ${Math.round(TARGET_MARGIN * 100)}% target`));

  const pipeRatio = inputs.revenueLast30 > 0 ? inputs.weightedPipeline / (inputs.revenueLast30 * PIPELINE_MULT) : 0;
  dims.push(scoreDim("pipeline", clamp(pipeRatio * 100, 0, 100),
    `${inputs.activeDeals} open deals, ${fmtMoney(inputs.weightedPipeline)} weighted`));

  dims.push(scoreDim("engagement", clamp((inputs.ctr / TARGET_CTR) * 100, 0, 100),
    `CTR ${Math.round(inputs.ctr * 1000) / 10}% vs ${Math.round(TARGET_CTR * 1000) / 10}% target`));

  const composite = Math.round(mean(dims.map((d) => d.score)));
  let rating: HealthResult["rating"];
  if (composite >= 80) rating = "EXCELLENT";
  else if (composite >= 65) rating = "GOOD";
  else if (composite >= 50) rating = "FAIR";
  else if (composite >= 40) rating = "WEAK";
  else rating = "CRITICAL";

  const weakest = [...dims].sort((a, b) => a.score - b.score)[0]?.key ?? null;

  return { dimensions: dims, composite, rating, weakest };
}

export function mean(xs: number[]): number {
  if (xs.length === 0) return 0;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function scoreDim(key: HealthDimensionKey, score: number, note: string): HealthDimension {
  return { key, label: HEALTH_DIMENSION_LABELS[key], score: Math.round(score), note };
}

export function fmtMoney(v: number): string {
  return v >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${v.toFixed(0)}`;
}