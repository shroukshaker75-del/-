import test from "node:test";
import assert from "node:assert/strict";
import { classifyHook, analyzeHookPatterns, HOOK_TYPES } from "./hooks";

test("classifyHook maps keyword patterns to hook types", () => {
  assert.equal(classifyHook("Did you know 90% of businesses fail at ads?"), "CURIOSITY");
  assert.equal(classifyHook("Use code JULY20 to get 20% off today"), "DISCOUNT");
  assert.equal(classifyHook("Hurry, only 10 spots left — offer ends tonight"), "URGENCY");
  assert.equal(classifyHook("Step-by-step guide to scale your local business"), "EDUCATION");
  assert.equal(classifyHook("Join 10,000+ customers who trust us"), "SOCIAL_PROOF");
  assert.equal(classifyHook("Stop struggling with wasted ad spend today"), "PAIN_POINT");
  assert.equal(classifyHook("Grow revenue 2x with this one tactic"), "RESULT");
  assert.equal(classifyHook("Is your ad budget working for you?"), "QUESTION");
  assert.equal(classifyHook("zzz 123"), "OTHER");
  assert.equal(classifyHook(""), "OTHER");
});

test("HOOK_TYPES is the fixed 9-element set", () => {
  assert.deepEqual([...HOOK_TYPES].sort(), [
    "CURIOSITY", "DISCOUNT", "EDUCATION", "OTHER", "PAIN_POINT", "QUESTION", "RESULT", "SOCIAL_PROOF", "URGENCY",
  ].sort());
});

test("analyzeHookPatterns clusters by type and finds best/worst", () => {
  const analysis = analyzeHookPatterns([
    { text: "Did you know X?", hookType: null, impressions: 5000, clicks: 150, conversions: 3, watchTimeSeconds: 600, cpa: 40, revenue: 300, ctr: 3 },
    { text: "Did you know Y?", hookType: null, impressions: 5000, clicks: 150, conversions: 3, watchTimeSeconds: 600, cpa: 40, revenue: 300, ctr: 3 },
    { text: "Get 20% off", hookType: null, impressions: 5000, clicks: 50, conversions: 1, watchTimeSeconds: 200, cpa: 90, revenue: 100, ctr: 1 },
    { text: "Get 20% off", hookType: null, impressions: 5000, clicks: 50, conversions: 1, watchTimeSeconds: 200, cpa: 90, revenue: 100, ctr: 1 },
  ]);
  const curios = analysis.patterns.find((p) => p.hookType === "CURIOSITY");
  const discount = analysis.patterns.find((p) => p.hookType === "DISCOUNT");
  assert.equal(curios?.count, 2);
  assert.equal(curios?.avgCtr, 3);
  assert.equal(discount?.avgCtr, 1);
  assert.equal(analysis.best, "CURIOSITY");
  assert.equal(analysis.worst, "DISCOUNT");
  assert.equal(analysis.method, "deterministic");
  assert.equal(curios?.avgCpa, 40);
});