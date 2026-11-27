import type {
  AdsBiddingStrategy,
  AdsCampaignType,
  AdsStatus,
} from "./types";
import {
  AdsCampaignTypeSchema,
  AdsBiddingStrategySchema,
  AdsStatusSchema,
} from "./types";

// ─── Feature 23: Google Ads catalog ───────────────────────────────────────────
// Constants for the recommendation + approval + launch workflow. Nothing here
// touches money — spend only happens after a human approves and launches.

export const ADS_CAMPAIGN_TYPES = ["SEARCH", "DISPLAY", "SHOPPING", "VIDEO", "PERFORMANCE_MAX"] as const;

export const ADS_BIDDING_STRATEGIES = [
  "MANUAL_CPC",
  "MAXIMIZE_CLICKS",
  "MAXIMIZE_CONVERSIONS",
  "TARGET_CPA",
  "TARGET_ROAS",
] as const;

export const ADS_STATUSES = [
  "DRAFT",
  "PENDING_REVIEW",
  "APPROVED",
  "REJECTED",
  "LAUNCHING",
  "LAUNCHED",
  "FAILED",
] as const;

export const ADS_CAMPAIGN_LABELS: Record<AdsCampaignType, string> = {
  SEARCH: "Search",
  DISPLAY: "Display",
  SHOPPING: "Shopping",
  VIDEO: "Video",
  PERFORMANCE_MAX: "Performance Max",
};

export const ADS_BIDDING_LABELS: Record<AdsBiddingStrategy, string> = {
  MANUAL_CPC: "Manual CPC",
  MAXIMIZE_CLICKS: "Maximize clicks",
  MAXIMIZE_CONVERSIONS: "Maximize conversions",
  TARGET_CPA: "Target CPA",
  TARGET_ROAS: "Target ROAS",
};

export const ADS_STATUS_LABELS: Record<AdsStatus, string> = {
  DRAFT: "Draft",
  PENDING_REVIEW: "Awaiting your review",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  LAUNCHING: "Launching…",
  LAUNCHED: "Live",
  FAILED: "Launch failed",
};

/** Sensible default budget guardrails for recommendations. */
export const ADS_BUDGET_LIMITS = {
  minDailyUsd: 5,
  maxDailyUsd: 10000,
  defaultDailyUsd: 25,
} as const;

/** Targeting suggestions the AI can choose from per campaign type. */
export const ADS_TARGETING_SUGGESTIONS: Record<AdsCampaignType, string[]> = {
  SEARCH: ["high-intent keywords", "exact-match queries", "local proximity", "device split"],
  DISPLAY: ["remarketing", "in-market audiences", "topics", "placements"],
  SHOPPING: ["product feed", "merchant category", "price range"],
  VIDEO: ["in-stream skippable", "YouTube placements", "affinity audiences"],
  PERFORMANCE_MAX: ["final URL feed", "asset groups", "audience signals"],
};