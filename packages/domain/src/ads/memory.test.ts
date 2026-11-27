import test from "node:test";
import assert from "node:assert/strict";
import { extractHookFromPrimaryText, extractWinningElements, suggestVariations } from "./memory";
import { scoreCreatives } from "./creative-analytics";

test("extractHookFromPrimaryText takes the first sentence", () => {
  assert.equal(extractHookFromPrimaryText("Did you know most cafes lose money on coffee?"), "Did you know most cafes lose money on coffee?");
  assert.equal(extractHookFromPrimaryText("Big claim here. Second sentence falls away."), "Big claim here.");
  assert.equal(extractHookFromPrimaryText("short"), "short");
  assert.equal(extractHookFromPrimaryText(""), "");
});

test("extractWinningElements pulls HOOK/HEADLINE/CTA from the winning creative", () => {
  const samples = [
    {
      id: "c1", label: "C1", headline: "Cafe Owners: Stop Losing Money",
      primaryText: "Did you know most cafes lose money on coffee? Here's the 3-step fix.",
      cta: "Book a Free Audit", mediaPrompt: "busy cafe, warm tones",
    },
    {
      id: "c2", label: "C2", headline: "Grow Your Cafe",
      primaryText: "Grow revenue 2x with this one tactic.",
      cta: "Get Started", mediaPrompt: null,
    },
  ];
  const scores = scoreCreatives([
    { id: "c1", label: "C1", rows: [{ spend: 500, impressions: 5000, reach: 4000, clicks: 100, leads: 10, conversions: 10, revenue: 2000 }] },
    { id: "c2", label: "C2", rows: [{ spend: 400, impressions: 4000, reach: 3200, clicks: 60, leads: 5, conversions: 5, revenue: 1000 }] },
  ]);
  const elements = extractWinningElements({ samples, scores });
  assert.ok(elements.length >= 3);
  const hook = elements.find((e) => e.elementType === "HOOK");
  const headline = elements.find((e) => e.elementType === "HEADLINE");
  const cta = elements.find((e) => e.elementType === "CTA");
  assert.equal(hook?.value, "Did you know most cafes lose money on coffee?");
  assert.equal(hook?.evidence.sourceCreativeId, "c1");
  assert.equal(headline?.value, "Cafe Owners: Stop Losing Money");
  assert.equal(cta?.value, "Book a Free Audit");
  // each distinct winning hook surface gets its own record (c1 + c2)
  assert.equal(elements.filter((e) => e.elementType === "HOOK").length, 2);
});

test("extractWinningElements returns [] with no eligible creative", () => {
  const elements = extractWinningElements({
    samples: [{ id: "x", label: "X", headline: "H", primaryText: "T.", cta: "C" }],
    scores: scoreCreatives([{ id: "x", label: "X", rows: [{ spend: 5, impressions: 100, reach: 80, clicks: 3, leads: 0, conversions: 0, revenue: 0 }] }]),
  });
  assert.deepEqual(elements, []);
});

test("suggestVariations produces deterministic, count-scoped ideas", () => {
  const elements = [
    { elementType: "HOOK" as const, value: "Did you know most cafes lose money?", metrics: { ctr: 3, cpa: 40, roas: 2, clicks: 100, conversions: 5 }, evidence: { sourceCreativeId: "c1", sourceLabel: "C1" } },
    { elementType: "CTA" as const, value: "Book a Free Audit", metrics: { ctr: 3, cpa: 40, roas: 2, clicks: 100, conversions: 5 }, evidence: { sourceCreativeId: "c1", sourceLabel: "C1" } },
  ];
  const ideas = suggestVariations(elements, 5);
  assert.equal(ideas.length, 5);
  assert.ok(ideas.some((i) => i.includes("Did you know most cafes lose money?")));
  assert.ok(ideas.some((i) => i.includes("Book a Free Audit")));
});