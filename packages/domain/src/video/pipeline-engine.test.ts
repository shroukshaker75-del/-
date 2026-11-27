import test from "node:test";
import assert from "node:assert/strict";
import { PipelineError, runScenePlan, runVideoHookPlan } from "./pipeline-engine";

// ─── pipeline-engine.test.ts — hook + scene engines: success, repair, failure ─

const PILLARS = ["Awareness", "Trust", "Conversion"];
const LAYERS = {
  brief: "Slim wallet launch",
  name: "Launch",
  format: "SHORT",
  videoType: "UGC",
  warnings: ["No personas yet"],
};

function okHookOutput() {
  return {
    variants: [
      { key: "a", hookType: "emotional", hook: "That knot", script: "Night after night the same knot in your chest.", rationale: "Pain point our audience shares.", pillar: "Awareness", tone: "FRIENDLY" },
      { key: "b", hookType: "curiosity", hook: "Why nobody tells you", script: "There is a quiet reason your posts flatline every week.", rationale: "Curiosity gap the persona keeps probing.", pillar: "Trust", tone: "EDUCATIONAL" },
      { key: "c", hookType: "controversial", hook: "Your gut is wrong", script: "Ad budgets on autopilot are a myth that costs real money.", rationale: "A confident stance our buyers debate.", pillar: "Conversion", tone: "PROFESSIONAL" },
      { key: "d", hookType: "educational", hook: "The 3-step fix", script: "Here is the three-step fix, no fluff and no upsell.", rationale: "The how-to payoff our buyers search for.", pillar: "Awareness", tone: "GEN_Z" },
    ],
  };
}

async function stub(format: "fixed" | "invalid-once" | "invalid-always" | "throw-once") {
  let calls = 0;
  const generateStructuredOutput = async <T>(_prompt: string, _schema: unknown): Promise<T> => {
    calls += 1;
    if (format === "fixed") return okHookOutput() as T;
    if (format === "throw-once") {
      if (calls === 1) throw new Error("provider exploded");
      return okHookOutput() as T;
    }
    const invalid = { ...okHookOutput(), variants: okHookOutput().variants.slice(0, 2) };
    if (format === "invalid-once") {
      const result = calls === 1 ? invalid : okHookOutput();
      return result as T;
    }
    return invalid as T;
  };
  return { generateStructuredOutput, calls: () => calls };
}

test("runVideoHookPlan: fixed valid output returns variants + warnings on first call", async () => {
  const { generateStructuredOutput, calls } = await stub("fixed");
  const result = await runVideoHookPlan({ layers: LAYERS, pillars: PILLARS, warnings: ["No personas yet"], generateStructuredOutput });
  assert.equal(result.variants.length, 4);
  assert.equal(result.warnings.length, 1);
  assert.equal(calls(), 1);
});

test("runVideoHookPlan: repair pass recovers from one invalid attempt", async () => {
  const { generateStructuredOutput, calls } = await stub("invalid-once");
  const result = await runVideoHookPlan({ layers: LAYERS, pillars: PILLARS, generateStructuredOutput });
  assert.equal(result.variants.length, 4);
  assert.equal(calls(), 2);
});

test("runVideoHookPlan: repairs after provider throws, then success", async () => {
  const { generateStructuredOutput, calls } = await stub("throw-once");
  const result = await runVideoHookPlan({ layers: LAYERS, pillars: PILLARS, generateStructuredOutput });
  assert.equal(result.variants.length, 4);
  assert.equal(calls(), 2);
});

test("runVideoHookPlan: double-invalid throws PipelineError, never persists", async () => {
  const { generateStructuredOutput, calls } = await stub("invalid-always");
  await assert.rejects(
    runVideoHookPlan({ layers: LAYERS, pillars: PILLARS, generateStructuredOutput }),
    (error: unknown) => error instanceof PipelineError,
  );
  assert.equal(calls(), 2);
  assert.equal(okHookOutput().variants.length, 4);
});

test("runScenePlan: valid plan returns scenes", async () => {
  const scenes = [
    { index: 0, title: "Hook", durationSeconds: 2, visual: "Close-up", narration: "Watch", caption: "It works" },
    { index: 1, title: "Proof", durationSeconds: 3, visual: "Result", narration: "See it", caption: "Real result" },
    { index: 2, title: "CTA", durationSeconds: 2, visual: "Brand", narration: "Get it", caption: "Get yours", onScreenText: "BrandCo" },
  ];
  let calls = 0;
  const generateStructuredOutput = async <T>(): Promise<T> => {
    calls += 1;
    return { scenes } as T;
  };
  const result = await runScenePlan({
    layers: { ...LAYERS, variant: { key: "a", hookType: "emotional", hook: "H", script: "Script body here for the scene plan.", pillar: "Awareness", tone: "FRIENDLY" } },
    generateStructuredOutput,
  });
  assert.equal(result.scenes.length, 3);
  assert.equal(calls, 1);
});

test("runScenePlan: double-invalid throws PipelineError", async () => {
  let calls = 0;
  const generateStructuredOutput = async <T>(): Promise<T> => {
    calls += 1;
    return { scenes: [] } as T;
  };
  await assert.rejects(
    runScenePlan({
      layers: { ...LAYERS, variant: { key: "a", hookType: "emotional", hook: "H", script: "Script body here.", pillar: "Awareness", tone: "FRIENDLY" } },
      generateStructuredOutput,
    }),
    PipelineError,
  );
  assert.equal(calls, 2);
});