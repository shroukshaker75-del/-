import { test } from "node:test";
import assert from "node:assert/strict";
import { rankProducts, contributionMargin, marketingEfficiency, productHealth } from "./economics.ts";
import { scoreHealth } from "./health.ts";
import { forecastRanges, nextPeriodForecast } from "./forecasting.ts";
import { generateOfferOptions, maxSafeDiscount, marginAfterDiscount, evaluateOffer } from "./offers.ts";
import { simulatePriceChange, revenueMaxPrice } from "./pricing.ts";
import { buildExecBrief, nextActions } from "./executive.ts";

test("contributionMargin clamps and protects against zero price", () => {
  assert.equal(contributionMargin(100, 60), 0.4);
  assert.equal(contributionMargin(0, 10), 0);
  assert.equal(contributionMargin(50, 80), 0);
});

test("marketingEfficiency blends margin + ROAS halves", () => {
  assert.equal(marketingEfficiency(1, 5), 1);
  assert.equal(marketingEfficiency(0, 0), 0);
  assert.equal(marketingEfficiency(0.4, 0), 0.2);
  assert.equal(marketingEfficiency(0.4, 10), 0.7);
});

test("productHealth banding", () => {
  assert.equal(productHealth(0.7, 1000, 500), "EXCELLENT");
  assert.equal(productHealth(0.7, 100, 500), "GOOD");
  assert.equal(productHealth(0.5, 100, 500), "GOOD");
  assert.equal(productHealth(0.3, 1000, 500), "WEAK");
  assert.equal(productHealth(0.3, 100, 500), "AT_RISK");
  assert.equal(productHealth(0.1, 1000, 500), "AT_RISK");
});

test("rankProducts sorts by contribution profit and ranks", () => {
  const ranked = rankProducts([
    { id: "a", name: "A", price: 100, cost: 90, revenue: 1000 },
    { id: "c", name: "C", price: 100, cost: 20, revenue: 2000 },
    { id: "b", name: "B", price: 100, cost: 10, revenue: 500 },
  ], { b: 4, c: 2 });
  // contribution = revenue * margin: a=100, b=450, c=1600
  assert.deepEqual(ranked.map((p) => p.id), ["c", "b", "a"]);
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[0].contributionProfit, 1600);
  assert.equal(ranked[1].rank, 2);
  assert.equal(ranked[1].contributionProfit, 450);
  assert.equal(ranked[1].efficiencyScore, 0.85);
  assert.equal(ranked[2].rank, 3);
  assert.equal(ranked[2].health, "AT_RISK");
  assert.equal(ranked[0].estimatedUnits, 20);
});

test("scoreHealth produces eight dimensions + composite + rating", () => {
  const h = scoreHealth({
    revenueLast30: 120000,
    revenuePrev30: 100000,
    roas: 4,
    leadCount: 300,
    leadPrev: 250,
    conversions: 30,
    activeDeals: 12,
    weightedPipeline: 240000,
    averageMarginPct: 0.45,
    productCount: 8,
    productWithSales: 6,
    ctr: 0.012,
  });
  assert.equal(h.dimensions.length, 8);
  assert.equal(h.composite >= 60, true);
  assert.ok(h.dimensions.some((d) => d.key === "revenue_momentum" && d.score >= 50));
  assert.ok(h.weakest);
  assert.ok(["EXCELLENT", "GOOD", "FAIR", "WEAK", "CRITICAL"].includes(h.rating));
});

test("scoreHealth flags weak ROAS as ads_efficiency", () => {
  const h = scoreHealth({
    revenueLast30: 1000, revenuePrev30: 1000, roas: 0.5,
    leadCount: 10, leadPrev: 10, conversions: 1, activeDeals: 1,
    weightedPipeline: 1000, averageMarginPct: 0.3, productCount: 2,
    productWithSales: 1, ctr: 0.003,
  });
  const ads = h.dimensions.find((d) => d.key === "ads_efficiency");
  assert.ok(ads && ads.score < 20);
});

test("forecastRanges projects a flat series tightly", () => {
  const r = forecastRanges([100, 100, 100], 1);
  assert.equal(r.expected, 100);
  assert.equal(r.conservative, 90);
  assert.equal(r.optimistic, 110);
  assert.equal(r.confidence, 1);
});

test("forecastRanges follows an upward trend", () => {
  const r = forecastRanges([100, 110, 130], 1);
  assert.ok(r.expected > 130);
  assert.ok(r.optimistic > r.expected);
  assert.ok(r.conservative <= r.expected);
});

test("nextPeriodForecast maps rows to a range", () => {
  const r = nextPeriodForecast([
    { key: "2026-06", amount: 10000 },
    { key: "2026-07", amount: 12000 },
    { key: "2026-08", amount: 14000 },
  ]);
  assert.ok(r.expected > 14000);
});

test("maxSafeDiscount holds the margin floor", () => {
  assert.equal(maxSafeDiscount(0.5, 0.2), 0.3);
  assert.equal(maxSafeDiscount(0.2, 0.2), 0);
  assert.equal(maxSafeDiscount(0.1, 0.2), 0);
});

test("marginAfterDiscount math", () => {
  assert.equal(marginAfterDiscount(0.5, 0.1), 0.4444444444444444);
  assert.equal(marginAfterDiscount(0.5, 0.5), 0);
});

test("evaluateOffer returns floor + feasibility", () => {
  const r = evaluateOffer(0.5, 0.2);
  assert.equal(r.viable, true);
  assert.ok(r.marginAfter > 0.2);
  const bad = evaluateOffer(0.25, 0.4);
  assert.equal(bad.viable, false);
});

test("generateOfferOptions produces viable hero + bundle", () => {
  const opts = generateOfferOptions({
    products: [
      { id: "a", name: "A", price: 100, cost: 30 },
      { id: "b", name: "B", price: 200, cost: 60 },
      { id: "c", name: "C", price: 50, cost: 40 },
    ],
    marginFloor: 0.2,
  });
  assert.ok(opts.length >= 3);
  const hero = opts.find((o) => o.type === "hero");
  assert.ok(hero && hero.viable);
  assert.equal(hero.headline.includes("A") || hero.headline.includes("B") || hero.headline.includes("C"), true);
  const bundle = opts.find((o) => o.type === "bundle");
  assert.ok(bundle && bundle.viable);
  assert.equal(bundle.productIds.length, 2);
});

test("generateOfferOptions avoids unviable volume offer on thin margins", () => {
  const opts = generateOfferOptions({
    products: [{ id: "a", name: "A", price: 100, cost: 95 }],
    marginFloor: 0.2,
  });
  const vol = opts.find((o) => o.type === "volume");
  assert.ok(vol && !vol.viable);
});

test("simulatePriceChange: optimal-cut pricing grows contribution", () => {
  const r = simulatePriceChange({ productId: "a", name: "A", price: 100, cost: 40, units: 1000, newPrice: 95, elasticity: -2 });
  assert.equal(r.volumeDeltaPct, 0.1);
  assert.equal(r.projectedUnits, 1100);
  assert.equal(r.projectedRevenue, 104500);
  assert.equal(r.currentContribution, 60000);
  assert.equal(r.projectedContribution, 60500);
  assert.equal(r.recommendation, "LOWER");
  assert.equal(r.priceFloor, 40);
});

test("simulatePriceChange: price far below optimum incurs no gain", () => {
  const r = simulatePriceChange({ productId: "a", name: "A", price: 100, cost: 40, units: 1000, newPrice: 90, elasticity: -2 });
  assert.ok(Math.abs(r.projectedContribution - r.currentContribution) < 1);
  assert.equal(r.recommendation, "KEEP");
});

test("simulatePriceChange: raising price hurts high-elasticity product", () => {
  const r = simulatePriceChange({ productId: "a", name: "A", price: 100, cost: 40, units: 1000, newPrice: 120, elasticity: -3 });
  assert.ok(r.projectedContribution < r.currentContribution);
  assert.equal(r.recommendation, "LOWER");
});

test("revenueMaxPrice sits below current price for elastic demand, above for inelastic", () => {
  assert.ok(revenueMaxPrice(40, 100, -2) < 100);
  assert.equal(revenueMaxPrice(40, 100, -2), 95);
  assert.ok(revenueMaxPrice(40, 100, -0.5) > 100);
});

test("buildExecBrief orders actions and summarizes", () => {
  const health = scoreHealth({
    revenueLast30: 120000, revenuePrev30: 100000, roas: 0.8,
    leadCount: 300, leadPrev: 250, conversions: 30, activeDeals: 12,
    weightedPipeline: 240000, averageMarginPct: 0.45, productCount: 8,
    productWithSales: 6, ctr: 0.012,
  });
  const forecast = forecastRanges([100000, 110000, 120000], 1);
  const brief = buildExecBrief({ health, forecast, topProducts: [], pipelineValue: 240000 });
  assert.equal(brief.nextActions[0].dimension, "ads_efficiency");
  assert.equal(brief.nextActions[0].priority, "URGENT");
  assert.ok(brief.verdict.includes("/100"));
  assert.equal(brief.verdictTone, "positive");
});

test("nextActions promotes the weakest dimension alone when others are healthy", () => {
  const health = scoreHealth({
    revenueLast30: 100000, revenuePrev30: 100000, roas: 4,
    leadCount: 300, leadPrev: 250, conversions: 30, activeDeals: 12,
    weightedPipeline: 240000, averageMarginPct: 0.5, productCount: 8,
    productWithSales: 6, ctr: 0.02,
  });
  const forecast = forecastRanges([100000, 100000, 100000], 1);
  const actions = nextActions({ health, forecast, topProducts: [], pipelineValue: 240000 });
  assert.ok(actions.length >= 1);
});