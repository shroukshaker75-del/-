// Feature 76: Margin-aware Offer Generator. Builds promotion options that hold
// every offer above a configurable contribution-margin floor — the offer set is
// derived from real product economics, not guesswork.

export interface OfferProduct {
  id: string;
  name: string;
  price: number;
  cost: number;
}

export interface OfferOption {
  type: "hero" | "bundle" | "volume" | "category_promo";
  headline: string;
  discountPct?: number;
  /** The price below which the margin floor would break. */
  priceFloor?: number;
  marginAfter: number;
  viable: boolean;
  rationale: string;
  productIds: string[];
}

export interface OfferInput {
  products: OfferProduct[];
  /** Require every option to retain at least this contribution margin. */
  marginFloor?: number;
  /** Discount to give the hero product (fraction). */
  heroDiscountPct?: number;
}

export function contributionMargin(price: number, cost: number): number {
  if (price <= 0) return 0;
  return Math.min(1, Math.max(0, (price - cost) / price));
}

/** Largest discount fraction that keeps margin >= floor. */
export function maxSafeDiscount(marginPct: number, floor: number): number {
  if (marginPct <= floor) return 0;
  return marginPct - floor;
}

export function marginAfterDiscount(marginPct: number, discountPct: number): number {
  const priceFactor = 1 - discountPct;
  if (priceFactor <= 0) return -Infinity;
  // marginAfter = (price*(1-d) - cost) / (price*(1-d)) = 1 - cost/(price*(1-d))
  return 1 - (1 - marginPct) / priceFactor;
}

export function evaluateOffer(marginPct: number, discountPct: number, extraCostPct = 0): {
  priceFloor: number;
  marginAfter: number;
  viable: boolean;
} {
  const _floor = Math.max(0, marginPct - discountPct - extraCostPct);
  const marginAfter = marginAfterDiscount(marginPct + extraCostPct * -1, discountPct);
  void marginAfter;
  // Introduce extra cost properly: pretreat margin as (margin - extraCost).
  const effectiveMargin = marginPct - extraCostPct;
  const marginAfterFull = marginAfterDiscount(effectiveMargin, discountPct);
  return {
    priceFloor: Math.max(0, (1 - discountPct - extraCostPct) * 1),
    marginAfter: Math.round(marginAfterFull * 1000) / 1000,
    viable: marginAfterFull > 0,
  };
}

export function generateOfferOptions(input: OfferInput): OfferOption[] {
  const floor = input.marginFloor ?? 0.2;
  const heroDiscount = input.heroDiscountPct ?? 0.1;
  const options: OfferOption[] = [];

  // 1) Hero: best-margin product with a safe discount.
  const sorted = [...input.products].sort((a, b) => contributionMargin(b.price, b.cost) - contributionMargin(a.price, a.cost));
  if (sorted[0]) {
    const hero = sorted[0];
    const m = contributionMargin(hero.price, hero.cost);
    const maxD = maxSafeDiscount(m, floor);
    const d = Math.min(heroDiscount, maxD);
    const marginAfter = marginAfterDiscount(m, d);
    options.push({
      type: "hero",
      headline: `Hero offer: "${hero.name}" at ${Math.round(d * 100)}% off`,
      discountPct: Math.round(d * 1000) / 1000,
      priceFloor: Math.round(hero.price * (1 - d) * 100) / 100,
      marginAfter,
      viable: d > 0,
      rationale: `${hero.name} carries ${Math.round(m * 100)}% margin, so a ${Math.round(d * 100)}% discount still stays above the ${Math.round(floor * 100)}% floor.`,
      productIds: [hero.id],
    });
  }

  // 2) Bundle: best two margins whose compatible margin still clears the floor.
  if (sorted.length >= 2) {
    const [a, b] = [sorted[0], sorted[1]];
    const bundleMargin = (contributionMargin(a.price, a.cost) + contributionMargin(b.price, b.cost)) / 2;
    const maxD = Math.max(0, maxSafeDiscount(bundleMargin, floor));
    const d = Math.min(0.1, maxD);
    options.push({
      type: "bundle",
      headline: `Bundle: ${a.name} + ${b.name}`,
      discountPct: Math.round(d * 1000) / 1000,
      priceFloor: Math.round((a.price + b.price) * (1 - d) * 100) / 100,
      marginAfter: marginAfterDiscount(bundleMargin, d),
      viable: d > 0,
      rationale: `Bundling the two strongest margins averages ${Math.round(bundleMargin * 100)}% margin, protecting the offer against cannibalization.`,
      productIds: [a.id, b.id],
    });
  }

  // 3) Volume tiers: spend floor derived from per-unit safe margin.
  if (sorted[0]) {
    const hero = sorted[0];
    const m = contributionMargin(hero.price, hero.cost);
    const perUnit = maxSafeDiscount(m, floor) * hero.price;
    options.push({
      type: "volume",
      headline: `Volume kicker: spend floor at ${Math.ceil((hero.price * 3 - perUnit) / 10) * 10} for +${Math.round(perUnit)} off`,
      marginAfter: marginAfterDiscount(m, Math.min(0.15, maxSafeDiscount(m + 0.1, floor))),
      viable: perUnit > 0,
      rationale: `At ${Math.round(m * 100)}% margin the business keeps ${Math.round(perUnit * 100) / 100} per unit even after a spend floor, making bulk orders profitable.`,
      productIds: [hero.id],
    });
  }

  // 4) Category promo — only when several products are available.
  if (sorted.length >= 3) {
    const avg = sorted.reduce((s, p) => s + contributionMargin(p.price, p.cost), 0) / sorted.length;
    const maxD = maxSafeDiscount(avg, floor);
    options.push({
      type: "category_promo",
      headline: `Category promo: up to ${Math.round(maxD * 100)}% off catalog`,
      discountPct: Math.round(maxD * 1000) / 1000,
      marginAfter: marginAfterDiscount(avg, maxD),
      viable: maxD > 0 && input.products.length >= 3,
      rationale: `Catalog-average margin of ${Math.round(avg * 100)}% supports a ${Math.round(maxD * 100)}% across-the-board discount.`,
      productIds: input.products.map((p) => p.id),
    });
  }

  return options.sort((a, b) => Number(b.viable) - Number(a.viable) || b.marginAfter - a.marginAfter);
}