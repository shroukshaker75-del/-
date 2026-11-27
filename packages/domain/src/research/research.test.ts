import test from "node:test";
import assert from "node:assert/strict";
import { ReportContentSchema } from "./types";
import { runResearch, type ResearchGenerateStructuredOutput } from "./engine";
import { buildSynthesisPrompt } from "./prompt";

// ─── research.test.ts — phase-2 output bounds ────────────────────────────────
//
// The report is one JSON object with 10 sections. Unbounded it overran the
// output cap and came back as truncated JSON, which failed validation *after*
// the full ~3,000-token prompt had already been billed — 12,102 prompt tokens
// across 6 calls that returned nothing. These tests pin the bounds that stop
// that, and the cap the engine actually sends.

/** A minimal compliant report, used as the base for overflow tests. */
function baseReport(): Record<string, unknown> {
  const summary = "A tight, specific finding.";
  const field = "A short supporting detail.";
  return {
    marketSize: { summary, estimatedValue: field, growthRate: field, trends: [field] },
    growthOpportunities: [
      { summary, opportunity: field, rationale: field, effort: "LOW", impact: "HIGH" },
    ],
    customerSegments: [
      { summary, name: field, description: field, size: field, needs: [field], channels: [field] },
    ],
    topCompetitors: [
      { summary, name: field, positioning: field, strengths: [field], weaknesses: [field], pricing: field },
    ],
    unservedNiches: [{ summary, niche: field, description: field, evidence: field }],
    commonObjections: [
      { summary, objection: field, frequency: "HIGH", counterStrategy: field },
    ],
    popularContentThemes: [
      { summary, theme: field, platforms: [field], exampleAngle: field },
    ],
    keywords: [
      {
        summary,
        keyword: field,
        intent: "COMMERCIAL",
        estimatedSearchDemand: field,
        difficulty: "LOW",
        opportunity: field,
      },
    ],
    pricingInsights: [{ summary, insight: field, priceRange: field, positioning: field }],
    painPoints: [
      { summary, painPoint: field, affectedSegment: field, severity: "MEDIUM", howBusinessSolvesIt: field },
    ],
  };
}

test("a compliant report validates", () => {
  const parsed = ReportContentSchema.safeParse(baseReport());
  assert.ok(parsed.success, parsed.success ? "" : parsed.error.message);
});

test("lists are capped, so a runaway report is rejected instead of truncated", () => {
  const report = baseReport();
  const item = (report.keywords as unknown[])[0];
  // 9 keywords — the "2-4 items per list" the model used to be trusted with.
  (report as Record<string, unknown>).keywords = Array.from({ length: 9 }, () => item);

  const parsed = ReportContentSchema.safeParse(report);
  assert.equal(parsed.success, false);
  assert.ok(
    parsed.success ? false : parsed.error.issues.some((i) => i.path.join(".") === "keywords"),
    "the keywords list cap should be what rejected it",
  );
});

test("prose fields are capped, so one long paragraph cannot blow the budget", () => {
  const report = baseReport();
  const marketSize = report.marketSize as Record<string, unknown>;
  marketSize.summary = "x".repeat(5000);

  const parsed = ReportContentSchema.safeParse(report);
  assert.equal(parsed.success, false);
});

test("nested list items are capped too", () => {
  const report = baseReport();
  const segment = (report.customerSegments as unknown[])[0] as Record<string, unknown>;
  segment.needs = Array.from({ length: 12 }, (_, i) => `need ${i}`);

  const parsed = ReportContentSchema.safeParse(report);
  assert.equal(parsed.success, false);
});

test("the synthesis prompt states the caps the schema enforces", () => {
  const prompt = buildSynthesisPrompt("MARKET", "notes");
  assert.match(prompt, /EXACTLY 3 items/);
  assert.match(prompt, /max 300 characters/);
  assert.match(prompt, /max 220 characters/);
  assert.match(prompt, /rejected if you exceed/);
});

test("runResearch sends an explicit output cap to the injected gateway", async () => {
  let seenMaxTokens: number | undefined;
  const generateStructuredOutput: ResearchGenerateStructuredOutput = (<T>(
    _prompt: string,
    _schema: unknown,
    options?: { maxTokens?: number },
  ): Promise<T> => {
    seenMaxTokens = options?.maxTokens;
    return Promise.resolve(baseReport() as T);
  }) as ResearchGenerateStructuredOutput;

  const result = await runResearch({
    type: "MARKET",
    brain: { businessName: "Northwind Coffee Roasters" },
    generateText: async () => ({ text: "A narrative of findings." }),
    generateStructuredOutput,
  });

  // The engine owns the cap rather than inheriting the gateway default, so the
  // bound and the schema that respects it cannot drift apart.
  assert.equal(seenMaxTokens, 8192);
  assert.equal(result.content.marketSize.summary, "A tight, specific finding.");
});

test("an oversized narrative is capped before it becomes phase 2's prompt", async () => {
  let synthesisPrompt = "";
  const generateStructuredOutput: ResearchGenerateStructuredOutput = (<T>(
    prompt: string,
    _schema: unknown,
  ): Promise<T> => {
    synthesisPrompt = prompt;
    return Promise.resolve(baseReport() as T);
  }) as ResearchGenerateStructuredOutput;

  await runResearch({
    type: "MARKET",
    generateText: async () => ({ text: "y".repeat(200_000) }),
    generateStructuredOutput,
  });

  // 200k chars of narrative must not reach the gateway.
  assert.ok(
    synthesisPrompt.length < 20_000,
    `synthesis prompt was ${synthesisPrompt.length} chars — the narrative cap is not applied`,
  );
});
