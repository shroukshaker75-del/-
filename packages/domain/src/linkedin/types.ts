import { z } from "zod";

// ─── Feature 24: LinkedIn platform types ──────────────────────────────────────
// Publishing options, media metadata, and analytics for LinkedIn company page
// posts. Platform-agnostic — worker adapter handles Marketing API specifics.

export const LinkedInPostTypeSchema = z.enum([
  "TEXT",
  "IMAGE",
  "VIDEO",
  "ARTICLE",
  "CAROUSEL",
  "POLL",
]);
export type LinkedInPostType = z.infer<typeof LinkedInPostTypeSchema>;

export const LinkedInMediaTypeSchema = z.enum(["IMAGE", "VIDEO", "DOCUMENT"]);
export type LinkedInMediaType = z.infer<typeof LinkedInMediaTypeSchema>;

export const LinkedInAudienceSchema = z.enum([
  "PUBLIC",
  "CONNECTIONS_ONLY",
  "GROUP_MEMBERS",
]);
export type LinkedInAudience = z.infer<typeof LinkedInAudienceSchema>;

/** Publishing options passed to LinkedInProvider.publish(). */
export const LinkedInPublishOptionsSchema = z.object({
  organizationId: z.string().trim().min(1),
  postType: LinkedInPostTypeSchema.default("TEXT"),
  caption: z.string().trim().max(3000).optional(),
  /** Article share URL (for ARTICLE post type). */
  articleUrl: z.string().url().optional(),
  /** Media asset IDs already uploaded via the media endpoint. */
  mediaAssetIds: z.array(z.string().trim().min(1)).max(9).optional(),
  audience: LinkedInAudienceSchema.default("PUBLIC"),
});
export type LinkedInPublishOptions = z.infer<typeof LinkedInPublishOptionsSchema>;

/** A single media item uploaded to LinkedIn before publishing. */
export const LinkedInMediaSchema = z.object({
  mediaId: z.string().min(1),
  url: z.string().url().optional(),
  type: LinkedInMediaTypeSchema,
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  durationMs: z.number().int().positive().optional(),
});
export type LinkedInMedia = z.infer<typeof LinkedInMediaSchema>;

/** Post-level analytics from LinkedIn Marketing API. */
export const LinkedInAnalyticsSchema = z.object({
  postId: z.string().min(1),
  impressions: z.number().int().min(0).optional(),
  clicks: z.number().int().min(0).optional(),
  likes: z.number().int().min(0).optional(),
  comments: z.number().int().min(0).optional(),
  shares: z.number().int().min(0).optional(),
  /** LinkedIn-specific: unique impressions (deduplicated viewers). */
  uniqueImpressions: z.number().int().min(0).optional(),
  /** LinkedIn-specific: follower gains from this post. */
  followerGains: z.number().int().min(0).optional(),
  fetchedAt: z.string().datetime(),
});
export type LinkedInAnalytics = z.infer<typeof LinkedInAnalyticsSchema>;
