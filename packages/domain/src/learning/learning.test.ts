import test from "node:test";
import assert from "node:assert/strict";
import {
  deriveConfidence,
  buildLearningsFromAdData,
  buildLearningsFromCrmData,
} from "./learning";
import type { LearningCandidate } from "./learning";

const base = (over: Partial<LearningCandidate["data"]>): LearningCandidate["data"] => ({
  campaigns: 1,
  creatives: 2,
  impressions: 10000,
  clicks: 400,
  conversions: 40,
  spend: 2000,
  revenue: 5000,
  ...over,
});

test("deriveConfidence scales with sample size", () => {
  assert.equal(deriveConfidence(30000, 80), "HIGH");
  assert.equal(deriveConfidence(8000, 20), "MEDIUM");
  assert.equal(deriveConfidence(2000, 3), "LOW");
});

test("buildLearningsFromAdData finds standout platform", () => {
  const cands: LearningCandidate[] = [
    { platform: "META", ctr: 1.2, cpa: 40, roas: 2, data: base({}) },
    { platform: "GOOGLE", ctr: 2.8, cpa: 22, roas: 4.2, data: base({ impressions: 30000, conversions: 90 }) },
    { platform: "TIKTOK", ctr: 1.0, cpa: 55, roas: 1.1, data: base({}) },
  ];
  const learnings = buildLearningsFromAdData(cands);
  assert.ok(learnings.length > 0);
  assert.ok(learnings.some((l) => l.platform === "GOOGLE" && l.confidence === "HIGH"));
  assert.ok(learnings.every((l) => l.evidence.impressions > 0));
});

test("small samples stay LOW confidence", () => {
  const learnings = buildLearningsFromAdData([
    { platform: "META", ctr: 3.0, cpa: null, roas: null, data: base({ impressions: 600, conversions: 1 }) },
    { platform: "GOOGLE", ctr: 2.0, cpa: null, roas: null, data: base({ impressions: 500, conversions: 1 }) },
  ]);
  assert.equal(learnings.length, 0);
});

test("buildLearningsFromCrmData surfaces revenue per lead", () => {
  const learnings = buildLearningsFromCrmData([
    { source: "TIKTOK", leads: 60, customers: 20, revenue: 3000 },
    { source: "GOOGLE", leads: 20, customers: 18, revenue: 4000 },
  ]);
  assert.ok(learnings.some((l) => l.platform === "GOOGLE" && l.source === "CRM" && l.confidence === "MEDIUM"));
});