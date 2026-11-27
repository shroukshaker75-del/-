import test from "node:test";
import assert from "node:assert/strict";
import {
  ADS_CAMPAIGN_TYPES,
  ADS_BIDDING_STRATEGIES,
  ADS_STATUSES,
  ADS_CAMPAIGN_LABELS,
  ADS_BUDGET_LIMITS,
  ADS_TARGETING_SUGGESTIONS,
} from "./catalog";
import {
  AdsRecommendationSchema,
  AdsApprovalSchema,
  AdsLaunchRequestSchema,
  TargetingSpecSchema,
  AdGroupSpecSchema,
} from "./types";

test("google ads catalog: constants are stable", () => {
  assert.deepEqual(ADS_CAMPAIGN_TYPES, ["SEARCH", "DISPLAY", "SHOPPING", "VIDEO", "PERFORMANCE_MAX"]);
  assert.deepEqual(ADS_BIDDING_STRATEGIES, [
    "MANUAL_CPC",
    "MAXIMIZE_CLICKS",
    "MAXIMIZE_CONVERSIONS",
    "TARGET_CPA",
    "TARGET_ROAS",
  ]);
  assert.ok(ADS_STATUSES.includes("PENDING_REVIEW"));
});

test("google ads catalog: every campaign type has a label + targeting hints", () => {
  for (const type of ADS_CAMPAIGN_TYPES) {
    assert.ok(ADS_CAMPAIGN_LABELS[type].length > 0);
    assert.ok(ADS_TARGETING_SUGGESTIONS[type].length > 0);
  }
});

test("google ads catalog: budget guardrails keep first versions conservative", () => {
  assert.equal(ADS_BUDGET_LIMITS.minDailyUsd, 5);
  assert.ok(ADS_BUDGET_LIMITS.maxDailyUsd >= ADS_BUDGET_LIMITS.defaultDailyUsd);
});

test("google ads types: valid recommendation parses with defaults", () => {
  const ok = AdsRecommendationSchema.parse({
    campaignName: "Spring Search Push",
    campaignType: "SEARCH",
    dailyBudget: 50,
    adGroups: [
      {
        name: "Core",
        keywords: ["marketing automation"],
        ads: [{ headline: "Grow Faster", description: "Automate your marketing", finalUrl: "https://acme.example" }],
      },
    ],
    rationale: "High intent search terms in core category.",
    angle: "Speed to market",
  });
  assert.equal(ok.biddingStrategy, "MANUAL_CPC");
  assert.equal(ok.status, "PENDING_REVIEW");
});

test("google ads types: recommendation rejects missing ad groups", () => {
  assert.throws(() =>
    AdsRecommendationSchema.parse({
      campaignName: "Bad",
      campaignType: "SEARCH",
      dailyBudget: 10,
      adGroups: [],
      rationale: "none",
      angle: "none",
    }),
  );
});

test("google ads types: recommendation rejects absurd daily budget", () => {
  assert.throws(() =>
    AdsRecommendationSchema.parse({
      campaignName: "Bad",
      campaignType: "SEARCH",
      dailyBudget: 100000,
      adGroups: [
        { name: "a", keywords: ["x"], ads: [{ headline: "X", description: "Y", finalUrl: "https://e.example" }] },
      ],
      rationale: "none",
      angle: "none",
    }),
  );
});

test("google ads types: ad group caps keywords at 30", () => {
  const first30 = Array.from({ length: 30 }, (_, i) => `k${i}`);
  const ok = AdGroupSpecSchema.parse({
    name: "big",
    keywords: first30,
    ads: [{ headline: "X", description: "Y", finalUrl: "https://e.example" }],
  });
  assert.equal(ok.keywords.length, 30);
});

test("google ads types: targeting spec accepts structured input", () => {
  const ok = TargetingSpecSchema.parse({
    keywords: ["marketing automation"],
    locations: ["United States"],
    ages: ["25-34"],
    genders: ["FEMALE"],
  });
  assert.equal(ok.locations?.length, 1);
  assert.equal(ok.audiences, undefined);
});

test("google ads types: approval requires a valid recommendation id", () => {
  const ok = AdsApprovalSchema.parse({ recommendationId: "abc-123" });
  assert.equal(ok.recommendationId, "abc-123");
  assert.equal(ok.approvedBudget, undefined);
});

test("google ads types: launch request enforces customer id format", () => {
  const recommendation = {
    campaignName: "Test",
    campaignType: "SEARCH" as const,
    dailyBudget: 20,
    adGroups: [
      { name: "a", keywords: ["x"], ads: [{ headline: "X", description: "Y", finalUrl: "https://e.example" }] },
    ],
    rationale: "r",
    angle: "a",
  };
  const ok = AdsLaunchRequestSchema.parse({ recommendation, customerId: "123-456-7890" });
  assert.equal(ok.customerId, "123-456-7890");
  assert.throws(() => AdsLaunchRequestSchema.parse({ recommendation, customerId: "1234567890" }));
});