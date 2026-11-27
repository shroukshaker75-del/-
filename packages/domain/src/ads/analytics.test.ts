import test from "node:test";
import assert from "node:assert/strict";
import { summarizePerformance, dailyTrendSeries, percentChange } from "./analytics";

test("summarizePerformance sums totals and derives rates", () => {
  const s = summarizePerformance([
    { spend: 100, impressions: 1000, reach: 800, clicks: 50, leads: 5, conversions: 2, revenue: 400 },
    { spend: 50, impressions: 500, reach: 400, clicks: 20, leads: 3, conversions: 1, revenue: 100 },
  ]);
  assert.equal(s.spend, 150);
  assert.equal(s.impressions, 1500);
  assert.equal(s.reach, 1200);
  assert.equal(s.clicks, 70);
  assert.equal(s.conversions, 3);
  assert.equal(s.revenue, 500);
  assert.equal(s.ctr, 4.67); // 70/1500*100
  assert.equal(s.cpc, 2.14); // 150/70
  assert.equal(s.cpm, 100); // 150 / 1.5
  assert.equal(s.cpa, 50); // 150/3
  assert.equal(s.roas, 3.33); // 500/150
});

test("summarizePerformance guards div-by-zero", () => {
  const s = summarizePerformance([]);
  assert.deepEqual(s, {
    spend: 0, impressions: 0, reach: 0, clicks: 0, leads: 0, conversions: 0, revenue: 0,
    frequency: null, ctr: 0, cpc: 0, cpm: 0, cpa: 0, roas: 0,
  });
});

test("dailyTrendSeries groups by calendar day, oldest first", () => {
  const series = dailyTrendSeries([
    { date: "2026-09-10", spend: 10, impressions: 100, reach: 80, clicks: 5, leads: 1, conversions: 0, revenue: 0 },
    { date: "2026-09-11", spend: 20, impressions: 200, reach: 150, clicks: 10, leads: 2, conversions: 1, revenue: 50 },
    { date: "2026-09-11T12:00:00Z", spend: 5, impressions: 50, reach: 40, clicks: 2, leads: 0, conversions: 0, revenue: 0 },
  ]);
  assert.equal(series.length, 2);
  assert.equal(series[0].date, "2026-09-10");
  assert.equal(series[1].date, "2026-09-11");
  assert.equal(series[1].summary.spend, 25);
  assert.equal(series[1].summary.clicks, 12);
});

test("percentChange returns signed %, null when baseline is 0", () => {
  assert.equal(percentChange(150, 100), 50);
  assert.equal(percentChange(50, 100), -50);
  assert.equal(percentChange(100, 0), null);
  assert.equal(percentChange(100, 100), 0);
});