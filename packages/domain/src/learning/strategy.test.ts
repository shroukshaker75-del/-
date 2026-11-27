import test from "node:test";
import assert from "node:assert/strict";
import { evolveStrategyVersion } from "./strategy";
import type { StrategyEvolutionInput } from "./strategy";

test("evolveStrategyVersion shifts toward a proven platform", () => {
  const input: StrategyEvolutionInput = {
    strategy: { sections: { channels: [{ name: "META", weight: 20 }, { name: "TIKTOK", weight: 10 }], budget: 1000 } },
    learnings: [{ platform: "TIKTOK", finding: "TIKTOK wins.", confidence: "HIGH", evidence: { campaigns: 1, creatives: 1, impressions: 20000, conversions: 60, spend: 1000, revenue: 5000 }, source: "AD_ANALYTICS" }],
    memory: [{ elementType: "PLATFORM", value: "TIKTOK", evidence: "learned", source: "LEARNING" }],
    stats: { revenue: 5000, spend: 1000, roas: 5 },
  };
  const result = evolveStrategyVersion(input);
  assert.ok(result.changes.some((c) => c.area === "channels" && c.change.includes("TIKTOK")));
  assert.ok(result.changes.some((c) => c.area === "budget"));
  assert.ok(result.changes.some((c) => c.area === "kpis"));
  assert.ok(result.usedEvidence.includes("TIKTOK"));
});

test("evolveStrategyVersion degrades KPI when ROAS is weak", () => {
  const result = evolveStrategyVersion({
    strategy: { sections: {} },
    learnings: [],
    memory: [],
    stats: { revenue: 400, spend: 500, roas: 0.8 },
  });
  assert.ok(result.changes.some((c) => c.area === "kpis" && c.change.includes("CPA reduction")));
});

test("evolveStrategyVersion holds when no evidence", () => {
  const result = evolveStrategyVersion({
    strategy: { sections: {} },
    learnings: [],
    memory: [],
    stats: { revenue: 0, spend: 0, roas: null },
  });
  assert.ok(result.changes.some((c) => c.area === "hold"));
});