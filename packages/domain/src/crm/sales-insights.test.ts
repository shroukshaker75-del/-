import test from "node:test";
import assert from "node:assert/strict";
import { buildSalesInsights } from "./sales-insights";

test("buildSalesInsights finds lead volume + AOV leaders", () => {
  const rows = [
    { source: "TIKTOK", leads: 120, customers: 40, revenue: 2000, spend: 900 },
    { source: "GOOGLE", leads: 30, customers: 28, revenue: 4000, spend: 1100 },
    { source: "META", leads: 60, customers: 10, revenue: 800, spend: 700 },
  ];
  const insights = buildSalesInsights(rows);
  assert.ok(insights.some((i) => i.kind === "LEAD_VOLUME" && i.source === "TIKTOK"));
  assert.ok(insights.some((i) => i.kind === "AOV" && i.headline.includes("GOOGLE")));
  assert.ok(insights.some((i) => i.kind === "CONVERSION" && i.source === "GOOGLE"));
  assert.ok(insights.some((i) => i.kind === "ROAS" && i.source === "GOOGLE"));
  assert.ok(insights.some((i) => i.kind === "EFFICIENCY" && i.source === null));
});

test("buildSalesInsights returns [] with no active data", () => {
  assert.deepEqual(buildSalesInsights([{ source: "EMAIL", leads: 0, customers: 0, revenue: 0 }]), []);
});