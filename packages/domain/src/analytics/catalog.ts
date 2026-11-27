// ─── Feature 25: Analytics catalog ────────────────────────────────────────────
// Platform → metric name mappings used by the analytics poller to know which
// metrics each platform can provide. Used as documentation and by the UI to
// grey-out unsupported metrics per platform.

/** Metrics tracked by PostAnalytics columns. */
export const POST_ANALYTIC_METRIC_NAMES = [
  "impressions",
  "reach",
  "views",
  "likes",
  "comments",
  "shares",
  "saves",
  "clicks",
  "videoViews",
  "followerGains",
] as const;

export type PostAnalyticMetricName = (typeof POST_ANALYTIC_METRIC_NAMES)[number];

/** Platform-scope: which adapters can return which normalized metrics. */
export const PLATFORM_ANALYTIC_METRICS: Record<string, readonly PostAnalyticMetricName[]> = {
  facebook: ["impressions", "reach", "likes", "comments", "shares", "saves", "clicks"],
  instagram: ["impressions", "reach", "likes", "comments", "saves", "videoViews", "clicks"],
  tiktok: [],
  linkedin: ["impressions", "reach", "likes", "comments", "shares", "clicks", "followerGains"],
} as const;