import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeFacebookInsights,
  normalizeInstagramInsights,
  normalizeLinkedInMetrics,
  normalizeTikTokInsights,
} from "./normalize";
import {
  computeEngagementRate,
  computeCTR,
  computeVideoViewRate,
  withDerivedMetrics,
  mergeSnapshots,
} from "./derived";
import {
  POST_ANALYTIC_METRIC_NAMES,
  PLATFORM_ANALYTIC_METRICS,
} from "./catalog";
import type { PostAnalyticsSnapshot } from "./types";

// ─── normalizeFacebookInsights ───────────────────────────────────────────────

test("Facebook flat object", () => {
  const result = normalizeFacebookInsights({
    impressions: 500,
    reach: 350,
    likes: 42,
    comments: 8,
    shares: 3,
    clicks: 12,
  });
  assert.equal(result.impressions, 500);
  assert.equal(result.reach, 350);
  assert.equal(result.likes, 42);
  assert.equal(result.comments, 8);
  assert.equal(result.shares, 3);
  assert.equal(result.clicks, 12);
});

test("Facebook nested insights.data format", () => {
  const raw = {
    insights: {
      data: [
        { name: "post_impressions_unique", values: [{ value: 1200 }] },
        { name: "post_engaged_users", values: [{ value: 300 }] },
        { name: "post_reactions_like_total", values: [{ value: 45 }] },
        { name: "post_comments_count", values: [{ value: 12 }] },
        { name: "post_shares_count", values: [{ value: 6 }] },
        { name: "post_clicks", values: [{ value: 20 }] },
      ],
    },
  };
  const result = normalizeFacebookInsights(raw);
  assert.equal(result.reach, 1200);
  assert.equal(result.likes, 45);
  assert.equal(result.comments, 12);
  assert.equal(result.shares, 6);
  assert.equal(result.clicks, 20);
});

test("Facebook null/undefined → empty snapshot", () => {
  assert.deepEqual(normalizeFacebookInsights(null), {});
  assert.deepEqual(normalizeFacebookInsights(undefined), {});
  assert.deepEqual(normalizeFacebookInsights("not an object"), {});
});

test("Facebook multi-entry insights.data picks last value", () => {
  const raw = {
    insights: {
      data: [
        {
          name: "impressions",
          values: [{ value: 100 }, { value: 200 }, { value: 300 }],
        },
      ],
    },
  };
  const result = normalizeFacebookInsights(raw);
  assert.equal(result.impressions, 300);
});

// ─── normalizeInstagramInsights ──────────────────────────────────────────────

test("Instagram nested format", () => {
  const raw = {
    insights: {
      data: [
        { name: "impressions", values: [{ value: 800 }] },
        { name: "reach", values: [{ value: 500 }] },
        { name: "saves", values: [{ value: 15 }] },
        { name: "video_views", values: [{ value: 210 }] },
      ],
    },
  };
  const result = normalizeInstagramInsights(raw);
  assert.equal(result.impressions, 800);
  assert.equal(result.reach, 500);
  assert.equal(result.saves, 15);
  assert.equal(result.videoViews, 210);
});

test("Instagram flat object", () => {
  const result = normalizeInstagramInsights({
    impressions: 300,
    likes: 22,
    comments: 5,
  });
  assert.equal(result.impressions, 300);
  assert.equal(result.likes, 22);
  assert.equal(result.comments, 5);
});

// ─── normalizeLinkedInMetrics ────────────────────────────────────────────────

test("LinkedIn flat object", () => {
  const result = normalizeLinkedInMetrics({
    impressions: 1200,
    clicks: 35,
    likes: 60,
    comments: 10,
    shares: 8,
    uniqueImpressions: 900,
    followerGains: 12,
  });
  assert.equal(result.impressions, 1200);
  assert.equal(result.clicks, 35);
  assert.equal(result.likes, 60);
  assert.equal(result.comments, 10);
  assert.equal(result.shares, 8);
  assert.equal(result.reach, 900);
  assert.equal(result.followerGains, 12);
});

test("LinkedIn with elements array (projections API)", () => {
  const raw = {
    elements: [
      { impressions: 500, clicks: 10, likes: 20 },
    ],
  };
  const result = normalizeLinkedInMetrics(raw);
  assert.equal(result.impressions, 500);
  assert.equal(result.clicks, 10);
  assert.equal(result.likes, 20);
});

// ─── normalizeTikTokInsights ─────────────────────────────────────────────────

test("TikTok always returns empty snapshot", () => {
  assert.deepEqual(normalizeTikTokInsights(), {});
  assert.deepEqual(normalizeTikTokInsights(), {});
});

// ─── computeEngagementRate ───────────────────────────────────────────────────

test("engagement rate: (42+8+3)/500 * 100 = 10.6", () => {
  const rate = computeEngagementRate({
    impressions: 500,
    likes: 42,
    comments: 8,
    shares: 3,
  });
  assert.ok(rate !== undefined);
  assert.ok(Math.abs(rate! - 10.6) < 0.1);
});

test("engagement rate: zero impressions → undefined", () => {
  assert.equal(
    computeEngagementRate({ impressions: 0, likes: 10, comments: 0, shares: 0 }),
    undefined,
  );
});

test("engagement rate: no impressions → undefined", () => {
  assert.equal(
    computeEngagementRate({ likes: 10, comments: 0, shares: 0 }),
    undefined,
  );
});

test("engagement rate: all zeros → 0", () => {
  assert.equal(
    computeEngagementRate({ impressions: 100, likes: 0, comments: 0, shares: 0 }),
    0,
  );
});

// ─── computeCTR ──────────────────────────────────────────────────────────────

test("CTR: 12/500 * 100 = 2.4", () => {
  const ctr = computeCTR({ impressions: 500, clicks: 12 });
  assert.ok(ctr !== undefined);
  assert.ok(Math.abs(ctr! - 2.4) < 0.1);
});

test("CTR: zero impressions → undefined", () => {
  assert.equal(computeCTR({ impressions: 0, clicks: 5 }), undefined);
});

test("CTR: clicks undefined → undefined", () => {
  assert.equal(computeCTR({ impressions: 100 }), undefined);
});

test("CTR: clicks zero → undefined", () => {
  assert.equal(computeCTR({ impressions: 100, clicks: 0 }), undefined);
});

// ─── computeVideoViewRate ────────────────────────────────────────────────────

test("video view rate: 210/800 * 100 = 26.25", () => {
  const rate = computeVideoViewRate({ impressions: 800, videoViews: 210 });
  assert.ok(rate !== undefined);
  assert.ok(Math.abs(rate! - 26.25) < 0.1);
});

test("video view rate: no videoViews → undefined", () => {
  assert.equal(computeVideoViewRate({ impressions: 100 }), undefined);
});

test("video view rate: zero videoViews → undefined", () => {
  assert.equal(computeVideoViewRate({ impressions: 100, videoViews: 0 }), undefined);
});

// ─── withDerivedMetrics ──────────────────────────────────────────────────────

test("withDerivedMetrics computes all three rates", () => {
  const snapshot: PostAnalyticsSnapshot = {
    impressions: 500,
    likes: 42,
    comments: 8,
    shares: 3,
    clicks: 12,
    videoViews: 210,
  };
  const enriched = withDerivedMetrics(snapshot);
  assert.ok(Math.abs((enriched.engagementRate ?? 0) - 10.6) < 0.1);
  assert.ok(Math.abs((enriched.ctr ?? 0) - 2.4) < 0.1);
  assert.ok(Math.abs((enriched.videoViewRate ?? 0) - 42) < 0.1);
});

test("withDerivedMetrics preserves undefined for insufficient data", () => {
  const snapshot: PostAnalyticsSnapshot = {};
  const enriched = withDerivedMetrics(snapshot);
  assert.equal(enriched.engagementRate, undefined);
  assert.equal(enriched.ctr, undefined);
  assert.equal(enriched.videoViewRate, undefined);
});

// ─── mergeSnapshots ──────────────────────────────────────────────────────────

test("mergeSnapshots adds field-by-field", () => {
  const a: PostAnalyticsSnapshot = { impressions: 100, likes: 10 };
  const b: PostAnalyticsSnapshot = { impressions: 200, likes: 5, comments: 2 };
  const merged = mergeSnapshots(a, b);
  assert.equal(merged.impressions, 300);
  assert.equal(merged.likes, 15);
  assert.equal(merged.comments, 2);
});

test("mergeSnapshots: undefined fields preserved from the other side", () => {
  const a: PostAnalyticsSnapshot = { impressions: 100, shares: 3 };
  const b: PostAnalyticsSnapshot = { impressions: 50 };
  const merged = mergeSnapshots(a, b);
  assert.equal(merged.impressions, 150);
  assert.equal(merged.shares, 3);
});

test("mergeSnapshots computes derived rates on merged totals", () => {
  const a: PostAnalyticsSnapshot = { impressions: 500, likes: 20, clicks: 5 };
  const b: PostAnalyticsSnapshot = { impressions: 500, likes: 25, clicks: 7 };
  const merged = mergeSnapshots(a, b);
  assert.ok(Math.abs((merged.engagementRate ?? 0) - 4.5) < 0.1);
  assert.ok(Math.abs((merged.ctr ?? 0) - 1.2) < 0.1);
});

// ─── catalog ─────────────────────────────────────────────────────────────────

test("POST_ANALYTIC_METRIC_NAMES includes expected metrics", () => {
  assert.ok(POST_ANALYTIC_METRIC_NAMES.includes("impressions"));
  assert.ok(POST_ANALYTIC_METRIC_NAMES.includes("videoViews"));
  assert.ok(POST_ANALYTIC_METRIC_NAMES.includes("followerGains"));
  assert.equal(POST_ANALYTIC_METRIC_NAMES.length, 10);
});

test("PLATFORM_ANALYTIC_METRICS has all adapters", () => {
  assert.ok("facebook" in PLATFORM_ANALYTIC_METRICS);
  assert.ok("instagram" in PLATFORM_ANALYTIC_METRICS);
  assert.ok("tiktok" in PLATFORM_ANALYTIC_METRICS);
  assert.ok("linkedin" in PLATFORM_ANALYTIC_METRICS);
  assert.deepEqual(PLATFORM_ANALYTIC_METRICS.tiktok, []);
  assert.ok(PLATFORM_ANALYTIC_METRICS.facebook.includes("clicks"));
  assert.ok(PLATFORM_ANALYTIC_METRICS.instagram.includes("saves"));
  assert.ok(PLATFORM_ANALYTIC_METRICS.linkedin.includes("followerGains"));
});