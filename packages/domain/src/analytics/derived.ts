// ─── Feature 25: Derived analytics metrics ────────────────────────────────────
// Rate metrics computed from raw platform counters. All return undefined when
// the denominator is missing or zero — no fake rates from empty data.

import type { PostAnalyticsSnapshot } from "./types";

/** (likes + comments + shares) / impressions, as a percentage. */
export function computeEngagementRate(
  snapshot: Pick<PostAnalyticsSnapshot, "impressions" | "likes" | "comments" | "shares">,
): number | undefined {
  const impressions = snapshot.impressions;
  if (!impressions || impressions <= 0) return undefined;
  const numerator = (snapshot.likes ?? 0) + (snapshot.comments ?? 0) + (snapshot.shares ?? 0);
  if (numerator <= 0) return 0;
  return round((numerator / impressions) * 100);
}

/** clicks / impressions, as a percentage. */
export function computeCTR(
  snapshot: Pick<PostAnalyticsSnapshot, "impressions" | "clicks">,
): number | undefined {
  const impressions = snapshot.impressions;
  const clicks = snapshot.clicks;
  if (!impressions || impressions <= 0 || clicks === undefined || clicks <= 0) {
    return undefined;
  }
  return round((clicks / impressions) * 100);
}

/** videoViews / impressions, as a percentage. */
export function computeVideoViewRate(
  snapshot: Pick<PostAnalyticsSnapshot, "impressions" | "videoViews">,
): number | undefined {
  const impressions = snapshot.impressions;
  const videoViews = snapshot.videoViews;
  if (!impressions || impressions <= 0 || videoViews === undefined || videoViews <= 0) {
    return undefined;
  }
  return round((videoViews / impressions) * 100);
}

/** Apply all three derived metrics to a snapshot in place (new object). */
export function withDerivedMetrics(
  snapshot: PostAnalyticsSnapshot,
): PostAnalyticsSnapshot {
  return {
    ...snapshot,
    engagementRate: computeEngagementRate(snapshot),
    ctr: computeCTR(snapshot),
    videoViewRate: computeVideoViewRate(snapshot),
  };
}

/** Sum two snapshots field-by-field for rollups (null-safe). */
export function mergeSnapshots(
  a: PostAnalyticsSnapshot,
  b: PostAnalyticsSnapshot,
): PostAnalyticsSnapshot {
  const keys = [
    "impressions",
    "reach",
    "views",
    "likes",
    "comments",
    "shares",
    "saves",
    "clicks",
    "profileVisits",
    "videoViews",
    "watchTimeSeconds",
    "followerGains",
    "attributedLeads",
    "attributedConversions",
  ] as const;
  const merged: PostAnalyticsSnapshot = {};
  for (const key of keys) {
    const av = a[key];
    const bv = b[key];
    if (av !== undefined && bv !== undefined) merged[key] = av + bv;
    else if (av !== undefined) merged[key] = av;
    else if (bv !== undefined) merged[key] = bv;
  }
  merged.engagementRate = computeEngagementRate(merged);
  merged.ctr = computeCTR(merged);
  merged.videoViewRate = computeVideoViewRate(merged);
  return merged;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}