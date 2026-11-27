import type {
  LinkedInAudience,
  LinkedInMediaType,
  LinkedInPostType,
} from "./types";
import {
  LinkedInPostTypeSchema,
  LinkedInMediaTypeSchema,
  LinkedInAudienceSchema,
} from "./types";

// ─── Feature 24: LinkedIn catalog ─────────────────────────────────────────────
// Constants the worker adapter and web UI share about LinkedIn publishing.

export const LINKEDIN_POST_TYPES = ["TEXT", "IMAGE", "VIDEO", "ARTICLE", "CAROUSEL", "POLL"] as const;

export const LINKEDIN_MEDIA_TYPES = ["IMAGE", "VIDEO", "DOCUMENT"] as const;

export const LINKEDIN_AUDIENCES = ["PUBLIC", "CONNECTIONS_ONLY", "GROUP_MEMBERS"] as const;

/** Human-readable labels for the UI. */
export const LINKEDIN_POST_LABELS: Record<LinkedInPostType, string> = {
  TEXT: "Text post",
  IMAGE: "Image post",
  VIDEO: "Video post",
  ARTICLE: "Article share",
  CAROUSEL: "Carousel (multi-image)",
  POLL: "Poll",
};

export const LINKEDIN_MEDIA_LABELS: Record<LinkedInMediaType, string> = {
  IMAGE: "Image",
  VIDEO: "Video",
  DOCUMENT: "Document",
};

export const LINKEDIN_AUDIENCE_LABELS: Record<LinkedInAudience, string> = {
  PUBLIC: "Anyone",
  CONNECTIONS_ONLY: "Connections only",
  GROUP_MEMBERS: "Group members only",
};

/** Media size constraints the adapter enforces before upload. */
export const LINKEDIN_MEDIA_LIMITS = {
  image: { maxBytes: 10 * 1024 * 1024, maxCount: 9 },
  video: { maxBytes: 5 * 1024 * 1024 * 1024, maxCount: 1 },
  document: { maxBytes: 256 * 1024 * 1024, maxCount: 1 },
} as const;