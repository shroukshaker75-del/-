import test from "node:test";
import assert from "node:assert/strict";
import {
  ContentReviewSchema,
  ScheduleRequestSchema,
  ScheduleSlotSchema,
  CampaignRequestSchema,
  CampaignUpdateSchema,
  AnalyticsSnapshotSchema,
} from "./types";

test("publishing types: schedule slot accepts full shape", () => {
  const slot = ScheduleSlotSchema.parse({
    accountId: "acc_1",
    scheduledFor: "2026-09-12T10:00:00.000Z",
    caption: "Big launch",
    hashtags: ["#launch", "#ai"],
    cta: "Get started",
    mediaAssetId: "med_1",
    campaignId: "cmp_1",
  });
  assert.equal(slot.accountId, "acc_1");
});

test("publishing types: schedule request rejects duplicate accounts", () => {
  const result = ScheduleRequestSchema.safeParse({
    targets: [
      { accountId: "acc_1", scheduledFor: "2026-09-12T10:00:00.000Z" },
      { accountId: "acc_1", scheduledFor: "2026-09-13T10:00:00.000Z" },
    ],
  });
  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(result.error.issues[0].path.join(".").includes("accountId"));
  }
});

test("publishing types: schedule request enforces bounds", () => {
  assert.equal(ScheduleRequestSchema.safeParse({ targets: [] }).success, false);
  assert.equal(
    ScheduleSlotSchema.safeParse({
      accountId: "acc_1",
      scheduledFor: "not-a-date",
    }).success,
    false,
  );
});

test("publishing types: review schema parses and enforces score/verdict", () => {
  const review = ContentReviewSchema.parse({
    score: 84,
    verdict: "PASS",
    issues: [],
    strengths: ["clear CTA"],
    summary: "Release-ready.",
  });
  assert.equal(review.verdict, "PASS");
  assert.equal(
    ContentReviewSchema.safeParse({
      score: 101,
      verdict: "PASS",
      issues: [],
      strengths: [],
      summary: "too big",
    }).success,
    false,
  );
  assert.equal(
    ContentReviewSchema.safeParse({
      score: 50,
      verdict: "MAYBE",
      issues: [],
      strengths: [],
      summary: "bad verdict",
    }).success,
    false,
  );
});

test("publishing types: campaign create requires a name", () => {
  assert.equal(CampaignRequestSchema.safeParse({ name: "Holiday Push" }).success, true);
  assert.equal(CampaignRequestSchema.safeParse({}).success, false);
});

test("publishing types: campaign update rejects empty payload", () => {
  assert.equal(CampaignUpdateSchema.safeParse({}).success, false);
  assert.equal(CampaignUpdateSchema.safeParse({ status: "ACTIVE" }).success, true);
  assert.equal(CampaignUpdateSchema.safeParse({ startsAt: "" }).success, true);
});

test("publishing types: analytics snapshot accepts partial stats", () => {
  const snapshot = AnalyticsSnapshotSchema.parse({
    views: 1200,
    fetchedAt: "2026-09-11T12:00:00.000Z",
  });
  assert.equal(snapshot.views, 1200);
  assert.equal(snapshot.likes, undefined);
});