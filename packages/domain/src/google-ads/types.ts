import { z } from "zod";

// ─── Feature 23: Google Ads integration types ─────────────────────────────────
// AI-generated campaign recommendations that require human approval before
// launch. No automatic spend — every recommendation must be explicitly approved.

export const AdsCampaignTypeSchema = z.enum([
  "SEARCH",
  "DISPLAY",
  "SHOPPING",
  "VIDEO",
  "PERFORMANCE_MAX",
]);
export type AdsCampaignType = z.infer<typeof AdsCampaignTypeSchema>;

export const AdsBiddingStrategySchema = z.enum([
  "MANUAL_CPC",
  "MAXIMIZE_CLICKS",
  "MAXIMIZE_CONVERSIONS",
  "TARGET_CPA",
  "TARGET_ROAS",
]);
export type AdsBiddingStrategy = z.infer<typeof AdsBiddingStrategySchema>;

export const AdsStatusSchema = z.enum(["DRAFT", "PENDING_REVIEW", "APPROVED", "REJECTED", "LAUNCHING", "LAUNCHED", "FAILED"]);
export type AdsStatus = z.infer<typeof AdsStatusSchema>;

/** Targeting: keywords, locations, demographics, audiences. */
export const TargetingSpecSchema = z.object({
  keywords: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
  negativeKeywords: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
  locations: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
  /** Age ranges, e.g. ["18-24", "25-34"]. */
  ages: z.array(z.string().trim().min(1).max(20)).max(10).optional(),
  /** Genders, e.g. ["FEMALE", "MALE", "UNSPECIFIED"]. */
  genders: z.array(z.string().trim().min(1).max(20)).max(5).optional(),
  /** Audience names to target (structured user list IDs). */
  audiences: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
});
export type TargetingSpec = z.infer<typeof TargetingSpecSchema>;

/** One ad group within a campaign with its ads + keywords. */
export const AdGroupSpecSchema = z.object({
  name: z.string().trim().min(1).max(120),
  keywords: z.array(z.string().trim().min(1).max(100)).max(30).default([]),
  negativeKeywords: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
  ads: z
    .array(
      z.object({
        headline: z.string().trim().min(1).max(30),
        headline2: z.string().trim().min(1).max(30).optional(),
        description: z.string().trim().min(1).max(90),
        finalUrl: z.string().url(),
        displayUrl: z.string().trim().min(1).max(35).optional(),
      }),
    )
    .min(1)
    .max(5),
});
export type AdGroupSpec = z.infer<typeof AdGroupSpecSchema>;

/** A complete AI-generated campaign plan. */
export const AdsRecommendationSchema = z.object({
  id: z.string().uuid().optional(),
  campaignName: z.string().trim().min(1).max(120),
  campaignType: AdsCampaignTypeSchema,
  dailyBudget: z.number().positive().max(10000),
  biddingStrategy: AdsBiddingStrategySchema.default("MANUAL_CPC"),
  targetCpa: z.number().positive().optional(),
  targetRoas: z.number().positive().optional(),
  adGroups: z.array(AdGroupSpecSchema).min(1).max(10),
  targeting: TargetingSpecSchema.default({}),
  rationale: z.string().trim().min(1).max(800),
  /** LLM-generated marketing angle / hook. */
  angle: z.string().trim().min(1).max(300),
  status: AdsStatusSchema.default("PENDING_REVIEW"),
  createdAt: z.string().datetime().optional(),
});
export type AdsRecommendation = z.infer<typeof AdsRecommendationSchema>;

/** Human approval (+ optional edits) of an AI recommendation. */
export const AdsApprovalSchema = z.object({
  recommendationId: z.string().min(1),
  approvedBudget: z.number().positive().max(10000).optional(),
  approvedDailyBudget: z.number().positive().max(10000).optional(),
  notes: z.string().trim().max(500).optional(),
});
export type AdsApproval = z.infer<typeof AdsApprovalSchema>;

/** The Google Ads launch request that actually hits the Ads API. */
export const AdsLaunchRequestSchema = z.object({
  recommendation: AdsRecommendationSchema,
  customerId: z.string().regex(/^\d{3}-\d{3}-\d{4}$/, "Customer ID must be XXX-XXX-XXXX"),
});
export type AdsLaunchRequest = z.infer<typeof AdsLaunchRequestSchema>;