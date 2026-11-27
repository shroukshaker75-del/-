import { z } from "zod";

// ─── Marketing History Type enum ──────────────────────────────────────────────

export const MarketingHistoryTypeEnum = z.enum(["CAMPAIGN", "AD", "CONTENT", "EMAIL"]);
export type MarketingHistoryType = z.infer<typeof MarketingHistoryTypeEnum>;

// Marketing metrics object: CTR, CPC, CPA, ROAS, conversions, revenue
export const MarketingMetricsSchema = z.object({
  ctr: z.number().nonnegative().optional(),
  cpc: z.number().nonnegative().optional(),
  cpa: z.number().nonnegative().optional(),
  roas: z.number().nonnegative().optional(),
  conversions: z.number().int().nonnegative().optional(),
  revenue: z.number().nonnegative().optional(),
});

export type MarketingMetrics = z.infer<typeof MarketingMetricsSchema>;

// ─── Marketing History ────────────────────────────────────────────────────────

export const MarketingHistorySchema = z.object({
  id: z.string().min(1),
  organizationId: z.string().min(1),
  businessBrainId: z.string().min(1),
  type: MarketingHistoryTypeEnum,
  title: z.string().min(1, "Title is required").max(300),
  description: z.string().max(2000).nullable().optional(),
  metrics: MarketingMetricsSchema.optional().nullable(),
  startedAt: z.date().nullable().optional(),
  endedAt: z.date().nullable().optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type MarketingHistory = z.infer<typeof MarketingHistorySchema>;

// Input schema for create/update (no id/createdAt/updatedAt/businessBrainId)
export const MarketingHistoryInputSchema = z.object({
  type: MarketingHistoryTypeEnum,
  title: z.string().min(1, "Title is required").max(300),
  description: z.string().max(2000).optional().or(z.literal("")),
  metrics: MarketingMetricsSchema.optional(),
  startedAt: z.coerce.date().optional(),
  endedAt: z.coerce.date().optional(),
});

export type MarketingHistoryInput = z.infer<typeof MarketingHistoryInputSchema>;
