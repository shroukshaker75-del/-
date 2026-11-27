import test from "node:test";
import assert from "node:assert/strict";
import { buildHookPlanPrompt, buildScenePlanPrompt } from "./pipeline-prompt";
import { buildKeyMomentsPrompt } from "./reels-prompt";

// ─── prompt builders: sections present, sanitization, fixed rules ────────────

const BASE_LAYERS = {
  brief: "Slim wallet launch campaign",
  name: "Launch",
  format: "SHORT",
  videoType: "UGC",
  brain: { businessName: "Acme", industry: "Retail" },
  strategy: {
    contentPillars: [
      { pillar: "Awareness", description: "Get known", formats: ["TIKTOK_SCRIPT"] },
      { pillar: "Proof", description: "Show results", formats: ["USER_GENERATED"] },
    ],
  },
};

test("buildHookPlanPrompt lists evidence layers, the brief, and the 4 fixed hooks", () => {
  const prompt = buildHookPlanPrompt(BASE_LAYERS);
  assert.match(prompt, /BUSINESS CONTEXT/);
  assert.match(prompt, /Acme/);
  assert.match(prompt, /"a" — hookType "emotional"/);
  assert.match(prompt, /"b" — hookType "curiosity"/);
  assert.match(prompt, /"d" — hookType "educational"/);
  assert.match(prompt, /Slim wallet launch campaign/);
  assert.match(prompt, /Awareness \| Proof/);
  assert.match(prompt, /STRICT JSON shape/);
});

test("buildHookPlanPrompt sanitizes + caps the brief", () => {
  const dirty = buildHookPlanPrompt({ ...BASE_LAYERS, brief: "a".repeat(5000) });
  assert.ok(!dirty.includes("a".repeat(5000)));
  assert.match(dirty, /Brief: a+/);
});

test("buildScenePlanPrompt embeds variant hook + script and demands 3-8 scenes", () => {
  const prompt = buildScenePlanPrompt({
    ...BASE_LAYERS,
    variant: { key: "b", hookType: "curiosity", hook: "Why nobody tells you", script: "The quiet reason your posts flatline.", pillar: "Awareness", tone: "EDUCATIONAL" },
  });
  assert.match(prompt, /Why nobody tells you/);
  assert.match(prompt, /quiet reason your posts flatline/);
  assert.match(prompt, /3-8 scenes/);
  assert.match(prompt, /{ "scenes": \[/);
});

test("buildKeyMomentsPrompt lists verbatim transcript with timestamps", () => {
  const prompt = buildKeyMomentsPrompt({
    videoTitle: "How to fix ads",
    transcript: [
      { index: 0, startMs: 0, endMs: 4000, text: "Welcome back." },
      { index: 1, startMs: 4000, endMs: 9000, text: "The one sentence your niche needed." },
    ],
    durationMs: 20_000,
  });
  assert.match(prompt, /The source video is 20s long/);
  assert.match(prompt, /0:00 - 0:04/);
  assert.match(prompt, /EXACTLY 3-4 distinct moments/);
  assert.match(prompt, /one sentence your niche needed/);
});