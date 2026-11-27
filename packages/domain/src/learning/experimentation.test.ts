import test from "node:test";
import assert from "node:assert/strict";
import { inferMetricFromGoal, inferDurationForMetric, formulateExperiment } from "./experimentation";
import type { ExperimentPlan } from "./experimentation";

test("inferMetricFromGoal maps common goals", () => {
  assert.equal(inferMetricFromGoal("Reduce CPA"), "CPA");
  assert.equal(inferMetricFromGoal("grow revenue and ROAS"), "REVENUE");
  assert.equal(inferMetricFromGoal("improve ctr"), "CTR");
  assert.equal(inferMetricFromGoal("more leads"), "CONVERSION_RATE");
});

test("inferDurationForMetric gives REVENUE/CPA a longer window", () => {
  assert.equal(inferDurationForMetric("CPA"), 14);
  assert.equal(inferDurationForMetric("REVENUE"), 14);
  assert.equal(inferDurationForMetric("CTR"), 7);
});

test("formulateExperiment produces a deterministic 4-variant plan", () => {
  const plan: ExperimentPlan = formulateExperiment({
    goal: "Reduce CPA",
    memory: [
      { elementType: "HOOK", value: "Did you know cafes lose money?", evidence: "x", source: "WINNING_CREATIVE" },
      { elementType: "PLATFORM", value: "META", evidence: "y", source: "LEARNING" },
    ],
    learnings: [{ platform: "META", finding: "META wins on CPA.", confidence: "HIGH", evidence: { campaigns: 1, creatives: 1, impressions: 20000, conversions: 60, spend: 1000, revenue: 5000 }, source: "AD_ANALYTICS" }],
  });
  assert.equal(plan.metric, "CPA");
  assert.equal(plan.durationDays, 14);
  assert.equal(plan.variants.length, 4);
  assert.equal(plan.variants[0].label, "Control");
  assert.ok(plan.variants[1].guidance.includes("Did you know cafes lose money?"));
  assert.ok(plan.successCriterion.includes("≥10%"));
  assert.ok(plan.hypothesis.includes("CPA"));
});