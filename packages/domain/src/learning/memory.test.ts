import test from "node:test";
import assert from "node:assert/strict";
import { mapElementType, promoteWinningElementsToMemory, promoteLearningsToMemory } from "./memory";
import type { WinningElement, WinningElementType } from "../ads/memory";
import type { LearningFinding } from "./learning";

const winEl = (type: WinningElementType, value: string): WinningElement => ({
  elementType: type,
  value,
  metrics: { ctr: 3, cpa: 30, roas: 2.5, clicks: 100, conversions: 8 },
  evidence: { sourceCreativeId: "c1", sourceLabel: "C1", platform: "META" },
});

test("mapElementType routes winning elements to memory categories", () => {
  assert.equal(mapElementType("HOOK"), "HOOK");
  assert.equal(mapElementType("CTA"), "CTA");
  assert.equal(mapElementType("PLATFORM"), "PLATFORM");
  assert.equal(mapElementType("HEADLINE"), "CREATIVE");
  assert.equal(mapElementType("VIDEO"), "CREATIVE");
});

test("promoteWinningElementsToMemory turns winners into rows with evidence", () => {
  const rows = promoteWinningElementsToMemory([winEl("HOOK", "Cafe owners lose money daily."), winEl("CTA", "Book a Free Audit")]);
  assert.equal(rows.length, 2);
  assert.ok(rows.some((r) => r.elementType === "HOOK" && r.source === "WINNING_CREATIVE"));
  const parsed = JSON.parse(rows[0].evidence);
  assert.equal(parsed.sourceCreativeId, "c1");
});

test("promoteLearningsToMemory gates on confidence and dedupes", () => {
  const learnings: LearningFinding[] = [
    {
      platform: "META",
      finding: "META wins on CTR.",
      confidence: "HIGH",
      evidence: { campaigns: 1, creatives: 1, impressions: 10000, conversions: 50, spend: 1000, revenue: 2500 },
      source: "AD_ANALYTICS",
    },
    {
      contentTopic: "how-to",
      finding: "How-to converts.",
      confidence: "LOW",
      evidence: { campaigns: 1, creatives: 1, impressions: 1000, conversions: 2, spend: 100, revenue: 100 },
      source: "AD_ANALYTICS",
    },
    {
      platform: "META",
      finding: "META row 2 (dupe platform).",
      confidence: "MEDIUM",
      evidence: { campaigns: 1, creatives: 1, impressions: 9000, conversions: 30, spend: 800, revenue: 2000 },
      source: "AD_ANALYTICS",
    },
  ];
  const rows = promoteLearningsToMemory(learnings, "MEDIUM");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].elementType, "PLATFORM");
  assert.deepEqual(rows.map((r) => r.value), ["META"]);
});