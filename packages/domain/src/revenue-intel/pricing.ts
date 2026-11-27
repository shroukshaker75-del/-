// Feature 77: Pricing simulation — price/volume sensitivity around a simple
// price-elasticity model, plus the contribution-maximizing price for a product.

export interface PriceSimulationInput {
  productId: string;
  name: string;
  price: number;
  cost: number;
  units: number;
  newPrice: number;
  /** % volume per % price. Default -2 (10% cut => +20% volume). */
  elasticity?: number;
}

export interface PriceSimulationResult {
  productId: string;
  name: string;
  currentPrice: number;
  newPrice: number;
  priceDeltaPct: number;
  volumeDeltaPct: number;
  projectedUnits: number;
  projectedRevenue: number;
  currentContribution: number;
  projectedContribution: number;
  contributionDelta: number;
  /** Price that maximizes contribution for the given elasticity. */
  revenueMaxPrice: number;
  priceFloor: number;
  recommendation: "RAISE" | "LOWER" | "KEEP";
}

/**
 * Price maximizing contribution under the linear demand model the simulation
 * uses: q(p) = q0[1 + E (p-p0)/p0]. Solving dC/dp = 0:
 *   p* = (E(c + p0) - p0) / (2E) = (c + p0)/2 - p0/(2E)
 * Inelastic demand (|E| small) pushes it up; elastic demand pushes it down.
 */
export function revenueMaxPrice(cost: number, currentPrice: number, elasticity: number): number {
  if (elasticity === 0) return currentPrice;
  const pStar = (elasticity * (cost + currentPrice) - currentPrice) / (2 * elasticity);
  return Math.max(0, pStar);
}

export function simulatePriceChange(input: PriceSimulationInput): PriceSimulationResult {
  const e = input.elasticity ?? -2;
  const priceDeltaPct = (input.newPrice - input.price) / input.price;
  const volumeDeltaPct = priceDeltaPct * e;
  const projectedUnits = Math.max(0, input.units * (1 + volumeDeltaPct));
  const projectedRevenue = projectedUnits * input.newPrice;
  const marginNow = input.price - input.cost;
  const marginNew = input.newPrice - input.cost;
  const currentContribution = input.units * marginNow;
  const projectedContribution = projectedUnits * marginNew;
  const maxPrice = revenueMaxPrice(input.cost, input.price, e);
  let recommendation: PriceSimulationResult["recommendation"] = "KEEP";
  if (projectedContribution > currentContribution + 1e-9) {
    recommendation = input.newPrice > input.price ? "RAISE" : "LOWER";
  } else if (projectedContribution < currentContribution - 1e-9) {
    recommendation = input.newPrice > input.price ? "LOWER" : "RAISE";
  }

  return {
    productId: input.productId,
    name: input.name,
    currentPrice: round2(input.price),
    newPrice: round2(input.newPrice),
    priceDeltaPct: round2(priceDeltaPct),
    volumeDeltaPct: round2(volumeDeltaPct),
    projectedUnits: Math.round(projectedUnits),
    projectedRevenue: round2(projectedRevenue),
    currentContribution: round2(currentContribution),
    projectedContribution: round2(projectedContribution),
    contributionDelta: round2(projectedContribution - currentContribution),
    revenueMaxPrice: round2(maxPrice),
    priceFloor: round2(input.cost),
    recommendation,
  };
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}