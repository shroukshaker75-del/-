import { z } from "zod";

export const TrendCategorySchema = z.enum([
  "ENGAGEMENT_SPIKE",
  "CONTENT_TYPE_RISE",
  "TOPIC_MOMENTUM",
  "HASHTAG_WAVE",
]);
export type TrendCategory = z.infer<typeof TrendCategorySchema>;

export const TrendStatusSchema = z.enum(["ACTIVE", "EXPIRED", "DISMISSED"]);
export type TrendStatus = z.infer<typeof TrendStatusSchema>;

/**
 * A single trend detected from analytics data or platform adapter.
 * All fields best-effort — adapters return what they report.
 */
export const TrendItemSchema = z.object({
  id: z.string().cuid().optional(),
  organizationId: z.string(),
  businessBrainId: z.string(),
  platform: z.string(),
  category: TrendCategorySchema,
  signal: z.string(),
  momentumScore: z.number().min(0).max(100),
  volumeDelta: z.number().optional(),
  samplePostIds: z.array(z.string()).optional(),
  sourcePostCount: z.number().int().min(0).optional(),
  aiInsight: z.string().optional(),
  detectedAt: z.date().optional(),
  expiresAt: z.date(),
  status: TrendStatusSchema.default("ACTIVE"),
});
export type TrendItem = z.infer<typeof TrendItemSchema>;

/**
 * Query shape for listing trends (used by GET /api/trends).
 */
export const TrendFilterSchema = z.object({
  organizationId: z.string(),
  platform: z.string().optional(),
  category: TrendCategorySchema.optional(),
  status: TrendStatusSchema.default("ACTIVE"),
  days: z.number().int().min(1).max(365).default(30),
  limit: z.number().int().min(1).max(200).default(50),
});
export type TrendFilter = z.infer<typeof TrendFilterSchema>;

/**
 * Normalized time-series point passed into the scanner.
 * Mirrors the shape of PostAnalytics without Prisma baggage.
 */
/**
 * One batched trend insight (signal → actionable text). Used by the worker's
 * org-level summarization so N trends cost ONE model call, not N.
 */
export const TrendInsightEntrySchema = z.object({
  signal: z.string(),
  insight: z.string().min(1).max(400),
});
export type TrendInsightEntry = z.infer<typeof TrendInsightEntrySchema>;

export const TrendInsightBatchSchema = z.array(TrendInsightEntrySchema).min(1).max(30);

export const TrendDataPointSchema = z.object({
  publishTargetId: z.string(),
  platform: z.string(),
  contentAssetType: z.string().optional(),
  impressions: z.number().default(0),
  likes: z.number().default(0),
  comments: z.number().default(0),
  shares: z.number().default(0),
  clicks: z.number().default(0),
  engagementRate: z.number().optional(),
  snapshotDate: z.string(),
});
export type TrendDataPoint = z.infer<typeof TrendDataPointSchema>;
