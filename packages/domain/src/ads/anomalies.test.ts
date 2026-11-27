import test from "node:test";
import assert from "node:assert/strict";
import { detectCampaignAnomalies } from "./anomalies";

const day = (date: string, over: Partial<{ spend: number; impressions: number; reach: number; clicks: number; leads: number; conversions: number; revenue: number; frequency: number }> = {}) => ({
  date,
  spend: over.spend ?? 100,
  impressions: over.impressions ?? 1000,
  reach: over.reach ?? 900,
  clicks: over.clicks ?? 30,
  leads: over.leads ?? 1,
  conversions: over.conversions ?? 1,
  revenue: over.revenue ?? 200,
  frequency: over.frequency ?? null,
});

test("detectCampaignAnomalies flags CPA spike and sorts criticals first", () => {
  const flags = detectCampaignAnomalies([
    {
      id: "c1", name: "Campaign 1", platform: "META", status: "ACTIVE",
      dailies: [
        day("2026-09-01", { spend: 100, conversions: 4 }),
        day("2026-09-02", { spend: 100, conversions: 4 }),
        day("2026-09-03", { spend: 100, conversions: 4 }),
        day("2026-09-04", { spend: 1000, conversions: 1 }), // CPA 1000 vs ~25 avg
      ],
    },
  ]);
  const spike = flags.find((f) => f.type === "CPA_SPIKE");
  assert.ok(spike, "expected CPA_SPIKE");
  assert.equal(spike?.severity, "critical");
  assert.equal(spike?.key, "CPA_SPIKE:c1");
  assert.equal(flags[0].severity, "critical");
  assert.ok(spike?.detail.includes("1000"));
});

test("detectCampaignAnomalies detects conversion stop", () => {
  const flags = detectCampaignAnomalies([
    {
      id: "c2", name: "Campaign 2", platform: "GOOGLE", status: "ACTIVE",
      dailies: [
        day("2026-09-01", { conversions: 5 }),
        day("2026-09-02", { conversions: 5 }),
        day("2026-09-03", { conversions: 0 }),
        day("2026-09-04", { conversions: 0 }),
        day("2026-09-05", { conversions: 0 }),
      ],
    },
  ]);
  const stop = flags.find((f) => f.type === "CONVERSION_STOP");
  assert.ok(stop);
  assert.ok(stop?.detail.includes("3 days"));
});

test("detectCampaignAnomalies detects delivery stop on active campaigns", () => {
  const flags = detectCampaignAnomalies([
    {
      id: "c3", name: "Campaign 3", platform: "TIKTOK", status: "ACTIVE",
      dailies: [
        day("2026-09-01", { impressions: 1000 }),
        day("2026-09-02", { impressions: 0 }),
        day("2026-09-03", { impressions: 0 }),
        day("2026-09-04", { impressions: 0 }),
      ],
    },
  ]);
  assert.ok(flags.some((f) => f.type === "DELIVERY_STOP" && f.severity === "critical"));
});

test("detectCampaignAnomalies flags high frequency and spend spike", () => {
  const flags = detectCampaignAnomalies([
    {
      id: "c4", name: "Campaign 4", platform: "META", status: "ACTIVE",
      dailies: [
        day("2026-09-01", { spend: 100 }),
        day("2026-09-02", { spend: 100 }),
        day("2026-09-03", { spend: 100 }),
        day("2026-09-04", { spend: 600, frequency: 4 }),
      ],
    },
  ]);
  assert.ok(flags.some((f) => f.type === "SPEND_SPIKE"));
  assert.ok(flags.some((f) => f.type === "FREQUENCY_HIGH"));
});

test("detectCampaignAnomalies stays silent with too little data", () => {
  const flags = detectCampaignAnomalies([
    {
      id: "c5", name: "Campaign 5", platform: "META", status: "ACTIVE",
      dailies: [day("2026-09-01")],
    },
  ]);
  assert.equal(flags.length, 0);
});