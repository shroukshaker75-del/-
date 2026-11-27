import test from "node:test";
import assert from "node:assert/strict";
import { detectFatigue } from "./fatigue";

test("detectFatigue flags a creative whose recent CTR slid 25%+ below baseline", () => {
  // First 6 days strong (3% CTR), last 3 days weak (1% CTR).
  const series = [
    ..."111111".split("").map((_, i) => ({ date: `2026-09-0${i + 1}`, ctr: 3, impressions: 1000 })),
    ..."222".split("").map((_, i) => ({ date: `2026-09-0${i + 7}`, ctr: 1, impressions: 1000 })),
  ];
  const v = detectFatigue(series);
  assert.equal(v.fatigued, true);
  assert.equal(v.reason, "TRENDING_DOWN");
  assert.ok(v.declinePct >= 66);
  assert.ok(v.baselineCtr > v.recentCtr);
});

test("detectFatigue says HEALTHY for a flat series", () => {
  const series = ["2026-09-01", "2026-09-02", "2026-09-03", "2026-09-04", "2026-09-05"]
    .map((date) => ({ date, ctr: 2.5, impressions: 1000 }));
  const v = detectFatigue(series);
  assert.equal(v.fatigued, false);
  assert.equal(v.reason, "HEALTHY");
});

test("detectFatigue needs >=4 usable days", () => {
  const v = detectFatigue([
    { date: "2026-09-01", ctr: 3, impressions: 1000 },
    { date: "2026-09-02", ctr: 1, impressions: 1000 },
  ]);
  assert.equal(v.fatigued, false);
  assert.equal(v.reason, "NEED_MORE_DATA");
});

test("detectFatigue respects min impressions for the trust window", () => {
  const series = [
    { date: "2026-09-01", ctr: 3, impressions: 1000 },
    { date: "2026-09-02", ctr: 3, impressions: 1000 },
    { date: "2026-09-03", ctr: 3, impressions: 1000 },
    { date: "2026-09-04", ctr: 3, impressions: 1000 },
    { date: "2026-09-05", ctr: 1, impressions: 400 },
    { date: "2026-09-06", ctr: 1, impressions: 400 },
  ];
  const v = detectFatigue(series, { minImpressions: 1000 });
  assert.equal(v.reason, "NEED_MORE_DATA");
});