import test from "node:test";
import assert from "node:assert/strict";
import { scoreCreatives, pickWinningCreative } from "./creative-analytics";

const rows = (clicks: number, conversions: number, impressions: number, spend: number, revenue: number) => [
  { spend, impressions, reach: impressions * 0.8, clicks, leads: conversions, conversions, revenue },
];

test("scoreCreatives ranks eligible creatives by CPA", () => {
  const scores = scoreCreatives([
    { id: "a", label: "Creative A", rows: rows(100, 10, 5000, 500, 1200) }, // cpa 50, roas 2.4
    { id: "b", label: "Creative B", rows: rows(80, 8, 4000, 600, 800) }, // cpa 75, roas 1.33
    { id: "c", label: "Creative C", rows: rows(5, 0, 200, 10, 0) }, // early
  ]);
  const [a, b, c] = scores;
  assert.equal(scores.length, 3);
  assert.equal(a.id, "a");
  assert.equal(a.rank, 1);
  assert.equal(a.status, "WINNING");
  assert.equal(b.rank, 2);
  assert.equal(b.status, "PROMISING");
  assert.equal(c.status, "EARLY");
  assert.equal(a.cpa, 50);
  assert.equal(pickWinningCreative(scores)?.id, "a");
});

test("scoreCreatives flags BEHIND when RAOS is under break-even", () => {
  const scores = scoreCreatives([
    { id: "bad", label: "Losing", rows: rows(60, 5, 3000, 600, 300) }, // roas 0.5
    { id: "good", label: "Winning", rows: rows(60, 5, 3000, 300, 900) }, // roas 3
  ]);
  const bad = scores.find((s) => s.id === "bad");
  assert.equal(bad?.status, "BEHIND");
  assert.equal(scores.find((s) => s.id === "good")?.status, "WINNING");
});

test("pickWinningCreative returns null with no eligible data", () => {
  const scores = scoreCreatives([
    { id: "early", label: "Early", rows: rows(2, 0, 100, 5, 0) },
  ]);
  assert.equal(pickWinningCreative(scores), null);
});