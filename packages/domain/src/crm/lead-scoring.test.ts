import test from "node:test";
import assert from "node:assert/strict";
import { scoreLead, scoreFromSignalText } from "./lead-scoring";

test("scoreLead labels HOT at high intent with behavior", () => {
  const r = scoreLead({
    source: "WEBSITE",
    platform: "META",
    pagesViewed: ["/pricing", "/features", "/pricing", "/contact"],
    messages: [{ from: "lead", body: "We have budget approved" }],
    productInterest: "Pro plan",
    purchaseIntent: 85,
  });
  assert.equal(r.label, "HOT");
  assert.ok(r.score >= 70);
  assert.ok(r.reason.startsWith("HOT"));
  assert.ok(r.factors.some((f) => f.name === "purchase-intent"));
  assert.ok(r.factors.some((f) => f.name === "behavior"));
});

test("scoreLead labels COLD with no signals", () => {
  const r = scoreLead({ source: "MANUAL", status: "NEW" });
  assert.equal(r.label, "COLD");
  assert.equal(r.score, 3);
  assert.ok(r.reason.includes("no engagement signals"));
});

test("scoreLead labels WARM in the middle band", () => {
  const r = scoreLead({ source: "CAMPAIGN", pagesViewed: ["/pricing", "/features", "/contact"], purchaseIntent: 60 });
  assert.equal(r.label, "WARM");
  assert.ok(r.score >= 40 && r.score < 70);
});

test("LOST status caps a score down", () => {
  const r = scoreLead({ source: "WEBSITE", status: "LOST", purchaseIntent: 80 });
  assert.equal(r.label, "COLD");
  assert.ok(r.factors.some((f) => f.name === "status" && f.points < 0));
});

test("scoreFromSignalText recognizes buying language", () => {
  assert.ok(scoreFromSignalText("I have a budget approved and am ready") > 0);
  assert.ok(scoreFromSignalText("no thanks, not interested") < 0);
  assert.equal(scoreFromSignalText(""), 0);
});

test("scoreLead is deterministic and clamps to 0-100", () => {
  const a = scoreLead({ source: "REFERRAL", pagesViewed: ["/a", "/b", "/c"], purchaseIntent: 95, status: "QUALIFIED" });
  const b = scoreLead({ source: "REFERRAL", pagesViewed: ["/a", "/b", "/c"], purchaseIntent: 95, status: "QUALIFIED" });
  assert.deepEqual(a, b);
  assert.ok(a.score <= 100);
});