import { z } from "zod";

// ─── Feature 20: Publishing Engine types ──────────────────────────────────────
// Schedules, AI-review reports, campaigns, and analytics snapshots. Everything
// here is platform-agnostic — TikTok-specific behavior lives in the worker
// adapter layer, never in this module.

export const ReviewSeveritySchema = z.enum(["LOW", "MEDIUM", "HIGH"]);
export const ReviewVerdictSchema = z.enum(["PASS", "REVISE"]);

export const ReviewIssueSchema = z.object({
  severity: ReviewSeveritySchema,
  /** What's wrong, readable. */
  message: z.string().min(1).max(300),
  /** Concrete fix suggestion for a human editor. */
  suggestion: z.string().min(1).max(300).optional(),
});

export const ContentReviewSchema = z.object({
  /** 0-100 quality score. */
  score: z.number().int().min(0).max(100),
  /** PASS = human can approve; REVISE = fix issues first. */
  verdict: ReviewVerdictSchema,
  issues: z.array(ReviewIssueSchema).max(12),
  strengths: z.array(z.string().min(1).max(200)).max(6),
  summary: z.string().min(1).max(500),
  /** Which channel/target this review was scoped to (optional). */
  channelHint: z.string().max(60).optional(),
  /** Safe to render anywhere — never includes raw store/API data. */
  reviewedAt: z.string().datetime().optional(),
});

export type ContentReview = z.infer<typeof ContentReviewSchema>;

/** One schedule slot in the "when + where + what rides along" answer. */
export const ScheduleSlotSchema = z.object({
  accountId: z.string().trim().min(1),
  /** ISO datetime for go-live. */
  scheduledFor: z.string().datetime(),
  caption: z.string().trim().min(1).max(500).optional(),
  hashtags: z.array(z.string().trim().min(1).max(60)).min(1).max(10).optional(),
  cta: z.string().trim().min(1).max(120).optional(),
  mediaAssetId: z.string().trim().min(1).optional(),
  campaignId: z.string().trim().min(1).optional(),
});

export const ScheduleRequestSchema = z
  .object({
    targets: z.array(ScheduleSlotSchema).min(1).max(20),
    organizationId: z.string().trim().min(1).optional(),
  })
  .superRefine((request, ctx) => {
    const seen = new Set<string>();
    for (const [index, slot] of request.targets.entries()) {
      if (seen.has(slot.accountId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["targets", index, "accountId"],
          message: `Account ${slot.accountId} appears more than once — one slot per account.`,
        });
      }
      seen.add(slot.accountId);
    }
  });

export type ScheduleSlot = z.infer<typeof ScheduleSlotSchema>;
export type ScheduleRequest = z.infer<typeof ScheduleRequestSchema>;

export const CampaignRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(400).optional(),
  startsAt: z.string().datetime().optional(),
  endsAt: z.string().datetime().optional(),
  status: z.enum(["PLANNED", "ACTIVE", "COMPLETED", "ARCHIVED"]).optional(),
  // Workspace grouping (strategy, audiences, content, budgets for a launch).
  objectives: z.record(z.string(), z.unknown()).optional(),
  audience: z.record(z.string(), z.unknown()).optional(),
  budget: z.record(z.string(), z.unknown()).optional(),
  channels: z.array(z.string().trim().min(1).max(60)).max(12).optional(),
  strategyId: z.string().trim().min(1).optional(),
});

export const CampaignUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z
      .string().trim().max(400)
      .nullable()
      .optional(),
    startsAt: z.string().datetime().or(z.literal("")).transform((v) => (v === "" ? null : v)).nullable().optional(),
    endsAt: z.string().datetime().or(z.literal("")).transform((v) => (v === "" ? null : v)).nullable().optional(),
    status: z.enum(["PLANNED", "ACTIVE", "COMPLETED", "ARCHIVED"]).optional(),
    objectives: z.record(z.string(), z.unknown()).nullable().optional(),
    audience: z.record(z.string(), z.unknown()).nullable().optional(),
    budget: z.record(z.string(), z.unknown()).nullable().optional(),
    channels: z.array(z.string().trim().min(1).max(60)).max(12).nullable().optional(),
    strategyId: z.string().trim().min(1).nullable().optional(),
  })
  .superRefine((update, ctx) => {
    if (Object.keys(update).length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [],
        message: "At least one field must be provided to update a campaign.",
      });
    }
  });

export type CampaignRequest = z.infer<typeof CampaignRequestSchema>;
export type CampaignUpdate = z.infer<typeof CampaignUpdateSchema>;

/**
 * Post-performance snapshot captured after a successful publish. Every stat is
 * optional and best-effort — the provider returns what the platform actually
 * reports; zeros are honest zeros, absence means unknown.
 */
export const AnalyticsSnapshotSchema = z.object({
  impressions: z.number().int().min(0).optional(),
  reach: z.number().int().min(0).optional(),
  views: z.number().int().min(0).optional(),
  likes: z.number().int().min(0).optional(),
  comments: z.number().int().min(0).optional(),
  shares: z.number().int().min(0).optional(),
  bookmarks: z.number().int().min(0).optional(),
  /** Feature 25: extended metrics mirrored into the publish-time snapshot. */
  clicks: z.number().int().min(0).optional(),
  videoViews: z.number().int().min(0).optional(),
  followerGains: z.number().int().min(0).optional(),
  fetchedAt: z.string().datetime(),
});

export type AnalyticsSnapshot = z.infer<typeof AnalyticsSnapshotSchema>;