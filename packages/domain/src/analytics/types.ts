import { z } from "zod";

// ─── Feature 25: Analytics Engine types ───────────────────────────────────────
// Normalized post-performance snapshot. This is the domain shape the worker
// writes to PostAnalytics and the API reads back. Every metric optional —
// platforms report different subsets; absence means unknown, zeros are honest.

export const PostAnalyticsSnapshotSchema = z.object({
  impressions: z.number().int().min(0).optional(),
  reach: z.number().int().min(0).optional(),
  views: z.number().int().min(0).optional(),
  likes: z.number().int().min(0).optional(),
  comments: z.number().int().min(0).optional(),
  shares: z.number().int().min(0).optional(),
  /** Bookmarks/saves (Instagram). */
  saves: z.number().int().min(0).optional(),
  /** Link clicks / profile visits. */
  clicks: z.number().int().min(0).optional(),
  /** Profile visits attributed to this post. */
  profileVisits: z.number().int().min(0).optional(),
  /** Video-specific views (TikTok/IG/Reels). */
  videoViews: z.number().int().min(0).optional(),
  /** Total watch time in seconds (video posts, when reported). */
  watchTimeSeconds: z.number().int().min(0).optional(),
  /** Net new followers attributed to this post. */
  followerGains: z.number().int().min(0).optional(),
  /** Attributed leads (UTM → Lead source campaign match). */
  attributedLeads: z.number().int().min(0).optional(),
  /** Attributed conversions (won deals / completed goals). */
  attributedConversions: z.number().int().min(0).optional(),

  /** Derived. */
  engagementRate: z.number().min(0).max(100).optional(),
  ctr: z.number().min(0).max(100).optional(),
  videoViewRate: z.number().min(0).max(100).optional(),
});

export type PostAnalyticsSnapshot = z.infer<typeof PostAnalyticsSnapshotSchema>;

/** Result of normalizing one platform's raw analytics response. */
export const NormalizedAnalyticsSchema = PostAnalyticsSnapshotSchema.extend({
  /** Parsed metric values before derived computation. */
  rawMetrics: z.record(z.number()).optional(),
});
export type NormalizedAnalytics = z.infer<typeof NormalizedAnalyticsSchema>;

/** Time-series aggregation window for the API routes. */
export const AnalyticsGranularitySchema = z.enum(["day", "week"]);
export type AnalyticsGranularity = z.infer<typeof AnalyticsGranularitySchema>;

/** One time-bucketed data point for charting. */
export const TimeSeriesPointSchema = z.object({
  bucket: z.string(),
  impressions: z.number().int().min(0).optional(),
  reach: z.number().int().min(0).optional(),
  views: z.number().int().min(0).optional(),
  likes: z.number().int().min(0).optional(),
  comments: z.number().int().min(0).optional(),
  shares: z.number().int().min(0).optional(),
  clicks: z.number().int().min(0).optional(),
  videoViews: z.number().int().min(0).optional(),
  engagementRate: z.number().min(0).max(100).optional(),
  ctr: z.number().min(0).max(100).optional(),
});
export type TimeSeriesPoint = z.infer<typeof TimeSeriesPointSchema>;

/** Per-content-rollup for "which content performed best". */
export const ContentRollupSchema = z.object({
  contentAssetId: z.string().min(1),
  hook: z.string(),
  type: z.string().optional(),
  impressions: z.number().int().min(0).optional(),
  reach: z.number().int().min(0).optional(),
  views: z.number().int().min(0).optional(),
  likes: z.number().int().min(0).optional(),
  comments: z.number().int().min(0).optional(),
  shares: z.number().int().min(0).optional(),
  clicks: z.number().int().min(0).optional(),
  engagementRate: z.number().min(0).max(100).optional(),
});
export type ContentRollup = z.infer<typeof ContentRollupSchema>;

/** Per-campaign rollup for "which campaign performed best". */
export const CampaignRollupSchema = z.object({
  campaignId: z.string().min(1),
  name: z.string(),
  impressions: z.number().int().min(0).optional(),
  reach: z.number().int().min(0).optional(),
  views: z.number().int().min(0).optional(),
  likes: z.number().int().min(0).optional(),
  comments: z.number().int().min(0).optional(),
  shares: z.number().int().min(0).optional(),
  clicks: z.number().int().min(0).optional(),
  engagementRate: z.number().min(0).max(100).optional(),
});
export type CampaignRollup = z.infer<typeof CampaignRollupSchema>;