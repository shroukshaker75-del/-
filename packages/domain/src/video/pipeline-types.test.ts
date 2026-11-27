import test from "node:test";
import assert from "node:assert/strict";
import {
  HOOK_KEYS,
  HOOK_TYPES,
  MANDATED_HOOK_TYPES,
  makeVideoHookPlanOutputSchema,
  ScenePlanSchema,
  VideoProjectRequestSchema,
  type VideoHookPlanOutput,
} from "./pipeline-types";

// ─── pipeline-types.test.ts — hook-plan membership, mandated mapping, scenes ─

const PILLARS = ["Awareness", "Trust", "Conversion"];

function validVariants(): VideoHookPlanOutput["variants"] {
  return [
    { key: "a", hookType: "emotional", hook: "That knot in your chest", script: "Night after night the same knot…", rationale: "Our audience's biggest pain is exactly this.", pillar: "Awareness", tone: "FRIENDLY" },
    { key: "b", hookType: "curiosity", hook: "Why nobody tells you this", script: "There is a quiet reason your posts flatline…", rationale: "Curiosity gap the strategy persona keeps probing.", pillar: "Trust", tone: "EDUCATIONAL" },
    { key: "c", hookType: "controversial", hook: "Your gut is wrong about ads", script: "Ad budgets on autopilot are a myth…", rationale: "A confident stance our trial users love to debate.", pillar: "Conversion", tone: "PROFESSIONAL" },
    { key: "d", hookType: "educational", hook: "The 3-step fix", script: "Here is the three-step fix, no fluff…", rationale: "The how-to payoff our buyers search for.", pillar: "Awareness", tone: "GEN_Z" },
  ];
}

test("HOOK_KEYS and HOOK_TYPES are fixed 4-element sets", () => {
  assert.deepEqual([...HOOK_KEYS], ["a", "b", "c", "d"]);
  assert.deepEqual([...HOOK_TYPES], ["emotional", "curiosity", "controversial", "educational"]);
});

test("MANDATED_HOOK_TYPES maps every key to its required type", () => {
  assert.equal(MANDATED_HOOK_TYPES.a, "emotional");
  assert.equal(MANDATED_HOOK_TYPES.b, "curiosity");
  assert.equal(MANDATED_HOOK_TYPES.c, "controversial");
  assert.equal(MANDATED_HOOK_TYPES.d, "educational");
});

test("valid hook plan passes the refined schema", () => {
  const schema = makeVideoHookPlanOutputSchema(PILLARS);
  assert.equal(schema.safeParse({ variants: validVariants() }).success, true);
});

test("duplicate key is rejected", () => {
  const schema = makeVideoHookPlanOutputSchema(PILLARS);
  const variants = validVariants();
  variants[3].key = "a";
  const result = schema.safeParse({ variants });
  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(result.error.issues.some((i) => i.path.join(".") === "variants.3.key"));
  }
});

test("missing key is rejected", () => {
  const schema = makeVideoHookPlanOutputSchema(PILLARS);
  assert.equal(schema.safeParse({ variants: validVariants().slice(0, 3) }).success, false);
  assert.equal(schema.safeParse({ variants: [] }).success, false);
});

test("wrong mandated hookType is rejected", () => {
  const schema = makeVideoHookPlanOutputSchema(PILLARS);
  const variants = validVariants();
  variants[0].hookType = "curiosity";
  const result = schema.safeParse({ variants });
  assert.equal(result.success, false);
});

test("pillar outside the strategy is rejected", () => {
  const schema = makeVideoHookPlanOutputSchema(PILLARS);
  const variants = validVariants();
  variants[1].pillar = "Vibes";
  const result = schema.safeParse({ variants });
  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(result.error.issues.some((i) => i.path.join(".") === "variants.1.pillar"));
  }
});

test("VideoProjectRequestSchema accepts a valid request and rejects bad format", () => {
  assert.equal(
    VideoProjectRequestSchema.safeParse({ name: "Launch", brief: "Slim wallet launch", format: "SHORT", videoType: "UGC" }).success,
    true,
  );
  assert.equal(
    VideoProjectRequestSchema.safeParse({ name: "Launch", brief: "Launch", format: "TALL", videoType: "UGC" }).success,
    false,
  );
});

test("ScenePlanSchema enforces 3-8 scenes with valid fields", () => {
  assert.equal(
    ScenePlanSchema.safeParse({
      scenes: [
        { index: 0, title: "Hook", durationSeconds: 2, visual: "Product close-up", narration: "Watch this", caption: "It works" },
        { index: 1, title: "Proof", durationSeconds: 3, visual: "Result", narration: "See the result", caption: "Real result" },
        { index: 2, title: "CTA", durationSeconds: 2, visual: "Brand", narration: "Get yours", caption: "Get yours", onScreenText: "BrandCo" },
      ],
    }).success,
    true,
  );
  assert.equal(ScenePlanSchema.safeParse({ scenes: [] }).success, false);
  assert.equal(
    ScenePlanSchema.safeParse({ scenes: [{ index: 0, title: "X", durationSeconds: 2, visual: "V", narration: "N", caption: "C" }] }).success,
    false,
  );
});