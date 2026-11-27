import type {
  MetaMediaType,
  MetaPostType,
  MetaTarget,
} from "./types";
import {
  MetaTargetSchema,
  MetaMediaTypeSchema,
  MetaPostTypeSchema,
} from "./types";

// ─── Feature 22: Meta catalog ─────────────────────────────────────────────────
// Constants the worker adapter and web UI share about Meta publishing.

export const META_TARGETS = ["FACEBOOK_PAGE", "INSTAGRAM_FEED", "INSTAGRAM_STORY"] as const;

export const META_MEDIA_TYPES = ["IMAGE", "VIDEO", "GIF"] as const;

export const META_POST_TYPES = ["TEXT", "IMAGE", "VIDEO", "LINK", "CAROUSEL", "STORY"] as const;

/** Human-readable labels for the UI. */
export const META_TARGET_LABELS: Record<MetaTarget, string> = {
  FACEBOOK_PAGE: "Facebook Page",
  INSTAGRAM_FEED: "Instagram Feed",
  INSTAGRAM_STORY: "Instagram Story",
};

export const META_MEDIA_LABELS: Record<MetaMediaType, string> = {
  IMAGE: "Image",
  VIDEO: "Video",
  GIF: "GIF",
};

/** Free-form account type suggestions per Meta surface. */
export const META_TYPE_SUGGESTIONS: Record<MetaTarget, string[]> = {
  FACEBOOK_PAGE: ["Business Page", "Community Page", "Fan Page"],
  INSTAGRAM_FEED: ["Business", "Creator", "Store"],
  INSTAGRAM_STORY: ["Business", "Creator"],
};

/** Engagement signals Meta reports per post, with their Graph API metric name. */
export const META_INSIGHT_METRICS: Record<string, string> = {
  impressions: "impressions",
  reach: "post_impressions_unique",
  engagement: "post_engaged_users",
  likes: "post_reactions_like_total",
  comments: "post_comments_count",
  shares: "post_shares_count",
  saves: "post_saves_count",
  clicks: "post_clicks",
};