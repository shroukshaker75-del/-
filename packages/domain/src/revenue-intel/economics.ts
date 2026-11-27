// Features 75 + 85: Product intelligence — contribution profit, margin-aware
// ranking, and marketing efficiency. Pure, deterministic math over the CRM
// economics inputs (price, cost, attributed revenue, campaign ROAS).

export interface ProductEconInput {
  id: string;
  name: string;
  /** Gross price per unit. */
  price: number;
  /** Fully loaded unit cost (0 when unknown). */
  cost: number;
  /** Attributed revenue for the lookback window. */
  revenue: number;
  /** Optional explicit units; falls back to revenue / price. */
  units?: number;
}

export interface ProductIntel {
  id: string;
  name: string;
  price: number;
  cost: number;
  marginPct: number;
  revenue: number;
  estimatedUnits: number;
  /** revenue x (1 - cost/price): the real value the business keeps after COGS. */
  contributionProfit: number;
  /** 0..1 blend: half margin share, half ROAS factor (capped at 5x ROAS). */
  efficiencyScore: number;
  rank: number;
  health: "EXCELLENT" | "GOOD" | "WEAK" | "AT_RISK";
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function contributionMargin(price: number, cost: number): number {
  if (price <= 0) return 0;
  return clamp((price - cost) / price, 0, 1);
}

/** Investor-style marketing efficiency: gross margin + ad ROAS, blended. */
export function marketingEfficiency(marginPct: number, roas: number): number {
  const marginShare = clamp(marginPct, 0, 1);
  const roasFactor = clamp(roas / 5, 0, 1);
  return 0.5 * marginShare + 0.5 * roasFactor;
}

export function productHealth(marginPct: number, revenue: number, medianRevenue: number): ProductIntel["health"] {
  if (marginPct < 0.2) return "AT_RISK";
  if (marginPct < 0.4) return revenue >= medianRevenue ? "WEAK" : "AT_RISK";
  if (marginPct < 0.6) return "GOOD";
  return revenue >= medianRevenue ? "EXCELLENT" : "GOOD";
}

/**
 * Rank products by contribution profit (revenue the business actually keeps)
 * and attach per-product health + efficiency. products with zero revenue sort
 * last; revenues equal to zero produce no units.
 */
export function rankProducts(inputs: ProductEconInput[], roasByProduct: Record<string, number> = {}): ProductIntel[] {
  const withMargin = inputs.map((p) => ({
    ...p,
    marginPct: contributionMargin(p.price, p.cost),
    estimatedUnits: p.units ?? (p.price > 0 ? p.revenue / p.price : 0),
  }));
  const medianRevenue = median(withMargin.map((p) => p.revenue));
  const intel: ProductIntel[] = withMargin
    .map((p, _i) => {
      const contributionProfit = p.revenue * p.marginPct;
      return {
        id: p.id,
        name: p.name,
        price: p.price,
        cost: p.cost,
        marginPct: p.marginPct,
        revenue: p.revenue,
        estimatedUnits: round2(p.estimatedUnits),
        contributionProfit: round2(contributionProfit),
        efficiencyScore: round2(p.revenue > 0 ? marketingEfficiency(p.marginPct, roasByProduct[p.id] ?? 0) : 0),
        rank: 0,
        health: productHealth(p.marginPct, p.revenue, medianRevenue),
      };
    })
    .sort((a, b) => b.contributionProfit - a.contributionProfit)
    .map((p, i) => ({ ...p, rank: i + 1 }));
  return intel;
}

export function mean(xs: number[]): number {
  if (xs.length === 0) return 0;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}