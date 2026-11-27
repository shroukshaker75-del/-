import { z } from "zod";

// ─── Feature 22: Meta (Facebook + Instagram) types ────────────────────────────
// Publishing options, media metadata, and insights for Facebook Pages and
// Instagram professional accounts. Platform-agnostic — worker adapter handles
// Graph API specifics.

export const MetaPostTypeSchema = z.enum(["TEXT", "IMAGE", "VIDEO", "LINK", "CAROUSEL", "STORY"]);
export type MetaPostType = z.infer<typeof MetaPostTypeSchema>;

export const MetaMediaTypeSchema = z.enum(["IMAGE", "VIDEO", "GIF"]);
export type MetaMediaType = z.infer<typeof MetaMediaTypeSchema>;

export const MetaTargetSchema = z.enum(["FACEBOOK_PAGE", "INSTAGRAM_FEED", "INSTAGRAM_STORY"]);
export type MetaTarget = z.infer<typeof MetaTargetSchema>;

/** Publishing options passed to MetaProvider.publish(). */
export const MetaPublishOptionsSchema = z.object({
  target: MetaTargetSchema,
  caption: z.string().trim().max(2200).optional(),
  hashtags: z.array(z.string().trim().max(60)).max(30).optional(),
  linkUrl: z.string().url().optional(),
  /** Media asset IDs already uploaded via the media endpoint. */
  mediaAssetIds: z.array(z.string().trim().min(1)).max(10).optional(),
  /** For Stories: expiry in seconds (default 24h). */
  storyExpiry: z.number().int().min(3600).max(604800).optional(),
});
export type MetaPublishOptions = z.infer<typeof MetaPublishOptionsSchema>;

/** A single media item uploaded to Meta before publishing. */
export const MetaMediaSchema = z.object({
  mediaId: z.string().min(1),
  url: z.string().url().optional(),
  type: MetaMediaTypeSchema,
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  durationMs: z.number().int().positive().optional(),
});
export type MetaMedia = z.infer<typeof MetaMediaSchema>;

/** Post-level engagement metrics from Meta Graph API. */
export const MetaInsightsSchema = z.object({
  postId: z.string().min(1),
  impressions: z.number().int().min(0).optional(),
  reach: z.number().int().min(0).optional(),
  engagement: z.number().int().min(0).optional(),
  likes: z.number().int().min(0).optional(),
  comments: z.number().int().min(0).optional(),
  shares: z.number().int().min(0).optional(),
  saves: z.number().int().min(0).optional(),
  clicks: z.number().int().min(0).optional(),
  /** Video-specific metrics. */
  videoViews: z.number().int().min(0).optional(),
  avgWatchTimeSec: z.number().min(0).optional(),
  fetchedAt: z.string().datetime(),
});
export type MetaInsights = z.infer<typeof MetaInsightsSchema>;

/** Comment on a Meta post. */
export const MetaCommentSchema = z.object({
  commentId: z.string().min(1),
  authorName: z.string().min(1),
  text: z.string().min(1).max(5000),
  createdAt: z.string().datetime(),
  likes: z.number().int().min(0).optional(),
});
export type MetaComment = z.infer<typeof MetaCommentSchema>;
