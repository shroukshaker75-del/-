import test from "node:test";
import assert from "node:assert/strict";
import { makeContentVariantsOutputSchema } from "./types";
import { runContentVariants, type ContentGenerateStructuredOutput } from "./engine";
import { buildContentVariantsPrompt } from "./prompt";

// Batching N variants into one call is only safe because the schema refuses the
// degenerate output. These tests pin that guard: if it regresses, the endpoint
// silently starts returning N copies of one asset, which is worse than the
// token saving is worth.

const PILLARS = ["CAC teardown", "Intent signal playbook", "Pipeline teardown"];

const schemaContext = { pillars: PILLARS, type: "LINKEDIN_POST", tone: "PROFESSIONAL", count: 3 };

function asset(hook: string, overrides: Record<string, unknown> = {}) {
  return {
    type: "LINKEDIN_POST",
    tone: "PROFESSIONAL",
    hook,
    body: "Body copy that comfortably clears the ten character minimum.",
    why: "Cites the CAC teardown pillar evidence for this angle.",
    pillar: PILLARS[0],
    ...overrides,
  };
}

const layers = {
  brain: { businessName: "Northbeam", industry: "B2B SaaS" },
  strategy: { contentPillars: PILLARS.map((p) => ({ pillar: p })) },
  brief: "Announce the Pipeline Ledger release.",
  type: "LINKEDIN_POST",
  tone: "PROFESSIONAL",
  pillars: PILLARS,
  directives: [
    "Lead with the boldest, most contrarian hook angle.",
    "Lead with a curiosity-gap hook.",
    "Lead with a concrete, specific proof point.",
  ],
};

// â”€â”€â”€ Schema â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

test("accepts N distinct, correctly-typed variants", () => {
  const schema = makeContentVariantsOutputSchema(schemaContext);
  const parsed = schema.safeParse({
    variants: [
      { variant: 1, asset: asset("Your CAC is a rounding error on the wrong accounts") },
      { variant: 2, asset: asset("Nobody asks why this channel underperforms") },
      { variant: 3, asset: asset("Three finance teams rejected this in one quarter") },
    ],
  });
  assert.equal(parsed.success, true);
});

test("rejects duplicated hooks â€” the guard that makes batching safe", () => {
  const schema = makeContentVariantsOutputSchema(schemaContext);
  const parsed = schema.safeParse({
    variants: [
      { variant: 1, asset: asset("Your CAC is wrong") },
      { variant: 2, asset: asset("Your CAC is wrong") },
      { variant: 3, asset: asset("A completely different angle") },
    ],
  });
  assert.equal(parsed.success, false);
  const message = parsed.success ? "" : parsed.error.issues.map((i) => i.message).join(" ");
  assert.match(message, /repeats variant 1's hook/);
});

test("duplicate-hook detection ignores case and surrounding whitespace", () => {
  const schema = makeContentVariantsOutputSchema(schemaContext);
  const parsed = schema.safeParse({
    variants: [
      { variant: 1, asset: asset("Your CAC is wrong") },
      { variant: 2, asset: asset("  your cac IS wrong  ") },
      { variant: 3, asset: asset("A completely different angle") },
    ],
  });
  assert.equal(parsed.success, false);
});

test("rejects a missing variant slot", () => {
  const schema = makeContentVariantsOutputSchema(schemaContext);
  const parsed = schema.safeParse({
    variants: [
      { variant: 1, asset: asset("Angle one") },
      { variant: 2, asset: asset("Angle two") },
    ],
  });
  assert.equal(parsed.success, false);
});

test("rejects a variant whose type or tone drifted from the request", () => {
  const schema = makeContentVariantsOutputSchema(schemaContext);
  const parsed = schema.safeParse({
    variants: [
      { variant: 1, asset: asset("Angle one") },
      { variant: 2, asset: asset("Angle two", { type: "EMAIL" }) },
      { variant: 3, asset: asset("Angle three", { tone: "FUNNY" }) },
    ],
  });
  assert.equal(parsed.success, false);
  const message = parsed.success ? "" : parsed.error.issues.map((i) => i.message).join(" ");
  assert.match(message, /does not match the requested type/);
  assert.match(message, /does not match the requested tone/);
});

test("rejects an invented pillar", () => {
  const schema = makeContentVariantsOutputSchema(schemaContext);
  const parsed = schema.safeParse({
    variants: [
      { variant: 1, asset: asset("Angle one", { pillar: "Viral memes" }) },
      { variant: 2, asset: asset("Angle two") },
      { variant: 3, asset: asset("Angle three") },
    ],
  });
  assert.equal(parsed.success, false);
});

// â”€â”€â”€ Engine â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

test("returns variants ordered by variant number, not by response order", async () => {
  const generateStructuredOutput = (async () => ({
    variants: [
      { variant: 3, asset: asset("Third angle") },
      { variant: 1, asset: asset("First angle") },
      { variant: 2, asset: asset("Second angle") },
    ],
  })) as unknown as ContentGenerateStructuredOutput;
  const result = await runContentVariants({
    layers,
    schemaContext,
    generateStructuredOutput,
  });
  assert.deepEqual(
    result.variants.map((v) => v.variant),
    [1, 2, 3],
  );
});

test("accepts a flattened batch (variants[i] missing the asset wrapper)", async () => {
  // Live regression: some providers returned { variant, type, hook, ... } with
  // no nested asset. The schema rejected it ("variants[i].asset Required") and
  // every batch silently fell back to three separate calls.
  let call = 0;
  const generateStructuredOutput = (async () => {
    call += 1;
    return {
      variants: [
        { variant: 1, ...asset("Flattened contrarian angle") },
        { variant: 2, ...asset("Flattened curiosity angle") },
        { variant: 3, ...asset("Flattened proof-point angle") },
      ],
    };
  }) as unknown as ContentGenerateStructuredOutput;

  const result = await runContentVariants({ layers, schemaContext, generateStructuredOutput });
  assert.equal(call, 1, "must succeed on the first batched call, no repair/fallback");
  assert.equal(result.variants.length, 3);
  assert.match(result.variants[0].asset.hook, /Flattened contrarian/);
});

test("sends ONE prompt, not one per variant", async () => {
  const prompts: string[] = [];
  const generateStructuredOutput = (async (prompt: string) => {
    prompts.push(prompt);
    return {
      variants: [
        { variant: 1, asset: asset("One") },
        { variant: 2, asset: asset("Two") },
        { variant: 3, asset: asset("Three") },
      ],
    };
  }) as unknown as ContentGenerateStructuredOutput;
  await runContentVariants({ layers, schemaContext, generateStructuredOutput });
  assert.equal(prompts.length, 1);
});

test("repairs once when the model returns a converged batch", async () => {
  let call = 0;
  const generateStructuredOutput = (async () => {
    call += 1;
    if (call === 1) {
      return {
        variants: [
          { variant: 1, asset: asset("Same hook") },
          { variant: 2, asset: asset("Same hook") },
          { variant: 3, asset: asset("Same hook") },
        ],
      };
    }
    return {
      variants: [
        { variant: 1, asset: asset("Contrarian angle") },
        { variant: 2, asset: asset("Curiosity gap angle") },
        { variant: 3, asset: asset("Proof point angle") },
      ],
    };
  }) as unknown as ContentGenerateStructuredOutput;
  const result = await runContentVariants({ layers, schemaContext, generateStructuredOutput });
  assert.equal(call, 2);
  assert.equal(result.variants.length, 3);
});

test("gives up after one repair instead of looping on a bad batch", async () => {
  let call = 0;
  const generateStructuredOutput = (async () => {
    call += 1;
    return {
      variants: [
        { variant: 1, asset: asset("Same hook") },
        { variant: 2, asset: asset("Same hook") },
        { variant: 3, asset: asset("Same hook") },
      ],
    };
  }) as unknown as ContentGenerateStructuredOutput;
  await assert.rejects(
    () => runContentVariants({ layers, schemaContext, generateStructuredOutput }),
    /after repair/,
  );
  assert.equal(call, 2, "must not retry past the single repair pass");
});

// â”€â”€â”€ Prompt â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

test("the prompt carries the evidence stack once and every directive", () => {
  const prompt = buildContentVariantsPrompt(layers);
  assert.equal(
    prompt.split("=== BUSINESS CONTEXT (from the Business Brain) ===").length - 1,
    1,
    "evidence stack must appear exactly once, not once per variant",
  );
  for (const directive of layers.directives) {
    assert.ok(prompt.includes(directive), `missing directive: ${directive}`);
  }
  assert.match(prompt, /MANDATORY DIFFERENTIATION/);
  // The declared JSON shape must match the validator: variants[i].asset.
  assert.match(prompt, /"variants":\s*\[/);
  assert.match(prompt, /"asset":\s*\{/);
});