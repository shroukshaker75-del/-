import test from "node:test";
import assert from "node:assert/strict";
import { generateRecommendations } from "./recommendations";
import type { RecommendationSource } from "./recommendations";

test("critical anomaly becomes an URGENT Fix-it card", () => {
  const out = generateRecommendations({
    anomalies: [{ title: "Campaign CPA increased 31% overnight", severity: "critical", campaign: "c1" }],
    winningCreative: null,
    staleTopic: null,
    fatiguedCount: 0,
  });
  assert.ok(out.some((r) => r.priority === "URGENT" && r.actionLabel === "Fix it" && r.action === "FIX"));
  assert.ok(out.every((r) => r.dedupeKey));
});

test("strong winning creative generates a Generate-content card", () => {
  const out = generateRecommendations({
    anomalies: [],
    winningCreative: { creativeId: "w1", label: "Win A", outperform: 1.7 },
    staleTopic: null,
    fatiguedCount: 0,
  });
  assert.ok(out.some((r) => r.actionLabel === "Generate content" && r.priority === "HIGH"));
});

test("stale topic resurfaces after 14 days", () => {
  const out = generateRecommendations({
    anomalies: [],
    winningCreative: null,
    staleTopic: { topic: "cafe tips", daysSinceLastUse: 21 },
    fatiguedCount: 0,
  });
  assert.ok(out.some((r) => r.category === "CONTENT" && r.title.includes("cafe tips")));
  assert.ok(out.some((r) => (r.dedupeKey as string).includes("topic:cafe tips")));
});

test("nothing-to-action emits an all-clear card, never an empty list", () => {
  const out = generateRecommendations({
    anomalies: [],
    winningCreative: null,
    staleTopic: null,
    fatiguedCount: 0,
  });
  assert.equal(out.length, 1);
  assert.ok(out[0].dedupeKey.startsWith("system:"));
});

test("anomaly + winning + budget recommendations dedupe keys are unique", () => {
  const out = generateRecommendations({
    anomalies: [{ title: "A1", severity: "critical" }],
    winningCreative: { creativeId: "w1", label: "W", outperform: 2 },
    staleTopic: { topic: "t", daysSinceLastUse: 30 },
    budget: [{ subject: "Scale up META", recommendation: "+20%", reasoning: "highest ROAS", action: "scale_up" }],
    fatiguedCount: 1,
  });
  const keys = out.map((r) => r.dedupeKey);
  assert.equal(new Set(keys).size, keys.length);
});