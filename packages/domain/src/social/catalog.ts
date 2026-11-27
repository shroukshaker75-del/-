import { z } from "zod";

// ─── Feature 19: Social Account Manager catalog ───────────────────────────────
// Platforms the content system can publish to. OAuth/real publishing is
// deferred — this catalog drives the registry UI and the publish checklist.

export const SOCIAL_PLATFORMS = [
  "TIKTOK",
  "INSTAGRAM",
  "FACEBOOK",
  "YOUTUBE",
  "LINKEDIN",
  "X",
  "THREADS",
  "SNAPCHAT",
] as const;

export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];
export const SocialPlatformSchema = z.enum(SOCIAL_PLATFORMS);

export const SOCIAL_ACCOUNT_STATUSES = ["ACTIVE", "INACTIVE", "DISCONNECTED"] as const;
export type SocialAccountStatus = (typeof SOCIAL_ACCOUNT_STATUSES)[number];
export const SocialAccountStatusSchema = z.enum(SOCIAL_ACCOUNT_STATUSES);

export const PUBLISH_TARGET_STATUSES = ["QUEUED", "SCHEDULED", "PUBLISHING", "PUBLISHED", "FAILED"] as const;
export type PublishTargetStatus = (typeof PUBLISH_TARGET_STATUSES)[number];
export const PublishTargetStatusSchema = z.enum(PUBLISH_TARGET_STATUSES);

/** Human-readable platform label. */
export const PLATFORM_LABELS: Record<SocialPlatform, string> = {
  TIKTOK: "TikTok",
  INSTAGRAM: "Instagram",
  FACEBOOK: "Facebook",
  YOUTUBE: "YouTube",
  LINKEDIN: "LinkedIn",
  X: "X / Twitter",
  THREADS: "Threads",
  SNAPCHAT: "Snapchat",
};

/** One line of guidance per platform (account naming conventions). */
export const PLATFORM_GUIDANCE: Record<SocialPlatform, string> = {
  TIKTOK: "Handle like @businessofficial; add one account per handle you actually manage",
  INSTAGRAM: "Handle like @business; separate accounts for store/community if managed",
  FACEBOOK: "Tip: a Business Page and a Community Page are separate accounts with different ids",
  YOUTUBE: "One account per channel — a Main Channel and a Shorts Channel are two records",
  LINKEDIN: "Company Page or personal profile — username is optional, display name matters",
  X: "Handle like @business; one record per X account you post from",
  THREADS: "Handle like @business; one record per Threads profile you post from",
  SNAPCHAT: "One record per Snapchat public profile / ad account you post from",
};

/** Suggested `type` annotations per platform (free-form labels, not an enum). */
export const PLATFORM_TYPE_SUGGESTIONS: Record<SocialPlatform, string[]> = {
  TIKTOK: ["Business", "Community", "Personal"],
  INSTAGRAM: ["Business", "Store", "Community", "Personal"],
  FACEBOOK: ["Business Page", "Community Page", "Fan Page"],
  YOUTUBE: ["Main Channel", "Shorts Channel"],
  LINKEDIN: ["Company Page", "Personal Profile"],
  X: ["Business", "Community", "Personal"],
  THREADS: ["Business", "Creator", "Personal"],
  SNAPCHAT: ["Public Profile", "Creator", "Business"],
};