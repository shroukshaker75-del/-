import test from "node:test";
import assert from "node:assert/strict";
import { evaluateExperiment, metricValue, EXPERIMENT_MIN_CLICKS_PER_VARIANT } from "./experiment";

test("evaluateExperiment crowns the higher CTR variant when sample suffices", () => {
  const v = evaluateExperiment(
    "CTR",
    { clicks: 100, conversions: 10, impressions: 5000, spend: 500, revenue: 1000 }, // 2%
    { clicks: 100, conversions: 10, impressions: 2500, spend: 500, revenue: 800 } // 4%
  );
  assert.equal(v.winner, "B");
  assert.notEqual(v.confidence, 0.1);
  assert.equal(v.sampleSize.a.clicks, 100);
  assert.equal(v.result.bMetric, 4);
});

test("evaluateExperiment treats CPA as lower-is-better", () => {
  const v = evaluateExperiment(
    "CPA",
    { clicks: 100, conversions: 10, impressions: 5000, spend: 200, revenue: 0 }, // 20
    { clicks: 100, conversions: 10, impressions: 5000, spend: 100, revenue: 0 } // 10
  );
  assert.equal(v.winner, "B");
  assert.equal(v.result.direction, "lower");
});

test("evaluateExperiment calls a draw for a thin margin and low confidence early", () => {
  const v = evaluateExperiment(
    "CONVERSION_RATE",
    { clicks: 100, conversions: 10, impressions: 5000, spend: 500, revenue: 0 }, // 10%
    { clicks: 100, conversions: 10, impressions: 5000, spend: 500, revenue: 0 } // 10%
  );
  assert.equal(v.winner, "DRAW");
  assert.equal(v.confidence, 0.5);
});

test("evaluateExperiment is INCONCLUSIVE with insufficient sample", () => {
  const v = evaluateExperiment(
    "CTR",
    { clicks: 5, conversions: 0, impressions: 100, spend: 10, revenue: 0 },
    { clicks: 5, conversions: 0, impressions: 100, spend: 10, revenue: 0 }
  );
  assert.equal(v.winner, "INCONCLUSIVE");
  assert.equal(v.confidence, 0.1);
  assert.ok(v.result.reason.includes(String(EXPERIMENT_MIN_CLICKS_PER_VARIANT)));
});

test("metricValue returns null when the metric is not computable", () => {
  assert.equal(metricValue("CTR", { clicks: 0, conversions: 0, impressions: 0, spend: 0, revenue: 0 }), null);
  assert.equal(metricValue("CPA", { clicks: 10, conversions: 0, impressions: 100, spend: 40, revenue: 0 }), null);
});