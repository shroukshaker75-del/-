import test from "node:test";
import assert from "node:assert/strict";
import {
  CREDIT_COSTS,
  TOPUP_PACKS,
  applyRollover,
  creditActionForFeature,
  creditCostForFeature,
  rolloverCap,
  topupPackById,
} from "./credits";
import { PLAN_CATALOG, planByTier } from "./catalog";

test("catalog sells credits, not generations", () => {
  const free = planByTier("FREE")!;
  const pro = planByTier("PRO")!;
  const growth = planByTier("GROWTH")!;
  const enterprise = planByTier("ENTERPRISE")!;
  assert.equal(free.limits.aiCreditsMonthly, 100);
  assert.equal(pro.limits.aiCreditsMonthly, 2000);
  assert.equal(growth.limits.aiCreditsMonthly, 10000);
  assert.equal(enterprise.limits.aiCreditsMonthly, 30000);
  for (const plan of PLAN_CATALOG) {
    assert.ok(!("aiGenerationsMonthly" in plan.limits), `${plan.tier} still has generations key`);
  }
});

test("internal cost table weights media over text", () => {
  assert.equal(CREDIT_COSTS.caption, 5);
  assert.equal(CREDIT_COSTS.strategy, 50);
  assert.equal(CREDIT_COSTS.image, 100);
  assert.equal(CREDIT_COSTS.shortVideo, 500);
  assert.equal(CREDIT_COSTS.premiumVideo, 1000);
  assert.ok(CREDIT_COSTS.shortVideo > CREDIT_COSTS.image);
  assert.ok(CREDIT_COSTS.image > CREDIT_COSTS.strategy);
  assert.ok(CREDIT_COSTS.strategy > CREDIT_COSTS.caption);
});

test("feature tags map to the right price", () => {
  assert.equal(creditActionForFeature("media-video"), "shortVideo");
  assert.equal(creditActionForFeature("media-video/premium"), "premiumVideo");
  assert.equal(creditActionForFeature("media-image"), "image");
  assert.equal(creditActionForFeature("strategy"), "strategy");
  assert.equal(creditActionForFeature("content"), "caption");
  assert.equal(creditActionForFeature("something-brand-new"), "defaultText");
  assert.equal(creditCostForFeature("media-image", "generate"), 100);
  assert.equal(creditCostForFeature("content", "batch"), 5);
});

test("rollover is capped at 2x monthly for one month", () => {
  assert.equal(rolloverCap(10000), 20000);
  assert.equal(rolloverCap(0), 0);
  assert.equal(applyRollover(30000, 10000), 20000);
  assert.equal(applyRollover(5000, 10000), 5000);
  assert.equal(applyRollover(0, 10000), 0);
  assert.equal(applyRollover(-5, 10000), 0);
});

test("top-up packs match the published offers", () => {
  assert.equal(TOPUP_PACKS.length, 2);
  assert.deepEqual(topupPackById("topup-5000"), {
    id: "topup-5000",
    credits: 5000,
    priceCents: 1500,
    label: "5,000 credits — $15",
  });
  assert.equal(topupPackById("topup-20000")?.priceCents, 4000);
  assert.equal(topupPackById("nope"), undefined);
});
