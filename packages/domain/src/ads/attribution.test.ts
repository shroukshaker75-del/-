import test from "node:test";
import assert from "node:assert/strict";
import { computeAttribution, ATTRIBUTION_MODELS } from "./attribution";

// One purchase $100, touches: click (2d earlier, source "ad-a"), lead (1d earlier, source "ad-a"), purchase (now, source "ad-b").
const CONVERSIONS = [
  { conversionId: "conv1", sourceKey: "ad-b", occurredAt: "2026-09-13T00:00:00Z", eventType: "PURCHASE", value: 100 },
];
const TOUCHES = [
  { conversionId: "conv1", sourceKey: "ad-a", occurredAt: "2026-09-11T00:00:00Z", eventType: "AD_CLICK" },
  { conversionId: "conv1", sourceKey: "ad-a", occurredAt: "2026-09-12T00:00:00Z", eventType: "LEAD" },
  { conversionId: "conv1", sourceKey: "ad-b", occurredAt: "2026-09-13T00:00:00Z", eventType: "PURCHASE" },
];

test("FIRST_TOUCH credits the earliest source, LAST_TOUCH the latest", () => {
  const report = computeAttribution(CONVERSIONS, TOUCHES);
  const ft = report.models.FIRST_TOUCH;
  const lt = report.models.LAST_TOUCH;
  assert.equal(ft.find((r) => r.sourceKey === "ad-a")?.attributedRevenue, 100);
  assert.equal(ft.find((r) => r.sourceKey === "ad-b"), undefined);
  assert.equal(lt.find((r) => r.sourceKey === "ad-b")?.attributedRevenue, 100);
  assert.equal(report.totalRevenue, 100);
});

test("LINEAR splits revenue equally across distinct sources", () => {
  const report = computeAttribution(CONVERSIONS, TOUCHES);
  const linear = report.models.LINEAR;
  const a = linear.find((r) => r.sourceKey === "ad-a");
  const b = linear.find((r) => r.sourceKey === "ad-b");
  assert.equal(a?.attributedRevenue, 50);
  assert.equal(b?.attributedRevenue, 50);
});

test("TIME_DECAY gives more to the closer touch", () => {
  const report = computeAttribution(CONVERSIONS, TOUCHES, { halfLifeDays: 1 });
  const td = report.models.TIME_DECAY;
  const a = td.find((r) => r.sourceKey === "ad-a");
  const b = td.find((r) => r.sourceKey === "ad-b");
  assert.ok(b && a);
  assert.ok(b.attributedRevenue > a.attributedRevenue, "closer touch should get more");
  const total = a.attributedRevenue + b.attributedRevenue;
  assert.ok(Math.abs(total - 100) < 0.01, "decay weights should normalize to 100");
});

test("dedupes a source to its first touch and counts each conversion once", () => {
  const report = computeAttribution(CONVERSIONS, TOUCHES);
  const conversions = report.models.FIRST_TOUCH.find((r) => r.sourceKey === "ad-a")?.conversions;
  assert.equal(conversions, 1);
});

test("a purchase with no prior touches credits its own source; missing source is unattributed", () => {
  const solo = computeAttribution(
    [{ conversionId: "solo", sourceKey: "ad-x", occurredAt: "2026-09-13T00:00:00Z", eventType: "PURCHASE", value: 60 }],
    []
  );
  for (const model of ATTRIBUTION_MODELS) {
    const row = solo.models[model].find((r) => r.sourceKey === "ad-x");
    assert.equal(row?.attributedRevenue, 60);
  }

  const orphan = computeAttribution(
    [{ conversionId: "nokey", sourceKey: "", occurredAt: "2026-09-13T00:00:00Z", eventType: "PURCHASE", value: 40 }],
    []
  );
  assert.equal(orphan.unattributed, 40);
  for (const model of ATTRIBUTION_MODELS) {
    assert.equal(orphan.models[model].length, 0);
  }
});