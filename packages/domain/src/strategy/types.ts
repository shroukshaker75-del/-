import { z } from "zod";

// ─── Canonical types for the Marketing Strategy Generator ────────────────────
// The synthesis layer: turns every approved artifact (brain, positioning,
// brand book, personas, research, audits, history) into one strategy document.

// ─── Section schemas (the nine strategy sections) ────────────────────────────

export const StrategyObjectiveSchema = z.object({
  /** One-sentence primary objective. */
  statement: z.string().min(1),
  /** Why this objective, given the business context (evidence-based). */
  rationale: z.string().min(1),
  /** e.g. "90 days", "Q4", "6 months". */
  timeframe: z.string().min(1),
  /** What must be true for the objective to be met, measurable. */
  successCriteria: z.array(z.string().min(1)).min(1).max(4),
});

export const StrategyAudienceSchema = z.object({
  /** Primary persona name (should match a stored persona when present). */
  primarySegment: z.string().min(1),
  /** Why this segment first — grounded in persona/research evidence. */
  rationale: z.string().min(1),
  /** Secondary segments to keep warm, lower priority. */
  secondarySegments: z.array(z.string().min(1)).max(4).default([]),
  /** Where this audience is reached, per evidence. */
  wateringHoles: z.array(z.string().min(1)).min(1).max(6),
});

export const StrategyPositioningSectionSchema = z.object({
  /** The UVP the strategy leads with (from approved positioning when present). */
  uvp: z.string().min(1),
  /** How the positioning is expressed across this strategy. */
  expression: z.string().min(1),
  /** Key differentiators to hammer in every channel (from approved positioning). */
  differentiators: z.array(z.string().min(1)).min(1).max(5),
});

export const StrategyOfferSchema = z.object({
  /** The core offer: what the audience is asked to buy/do. */
  coreOffer: z.string().min(1),
  /** Lead magnet / low-friction entry point (when applicable). */
  leadOffer: z.string().min(1),
  /** Urgency/reason-to-act framing. */
  urgency: z.string().min(1),
  /** Why the offer converts for THIS audience — evidence-based. */
  rationale: z.string().min(1),
});

export const CHANNEL_RATINGS = ["HIGH", "MEDIUM", "LOW"] as const;
export type ChannelRating = (typeof CHANNEL_RATINGS)[number];

export const ChannelRecommendationSchema = z.object({
  channel: z.string().min(1),
  rating: z.enum(CHANNEL_RATINGS),
  /** MUST cite evidence: audience behavior, product demonstrability, past
   *  performance, research findings — never "it's popular". */
  why: z.string().min(1),
  /** What to post/run there specifically. */
  play: z.string().min(1),
  /** Estimated effort level to run this channel well. */
  effort: z.enum(CHANNEL_RATINGS),
});

export const ContentPillarSchema = z.object({
  pillar: z.string().min(1),
  /** What this pillar covers and why it fits the audience. */
  description: z.string().min(1),
  /** Content formats for this pillar (short video, carousel, email…). */
  formats: z.array(z.string().min(1)).min(1).max(5),
  /** Roughly what share of content this pillar gets (e.g. "40%"). */
  share: z.string().min(1),
});

export const CampaignSchema = z.object({
  name: z.string().min(1),
  /** What the campaign does in one sentence. */
  description: z.string().min(1),
  /** Primary channel(s) this campaign runs on. */
  channels: z.array(z.string().min(1)).min(1).max(4),
  /** 2-4 concrete concrete steps to launch, in order. */
  steps: z.array(z.string().min(1)).min(2).max(6),
  /** What success looks like for this campaign. */
  goal: z.string().min(1),
});

export const BudgetAllocationSchema = z.object({
  /** e.g. "USD 500-1000/month" or "Time only (no paid spend)". */
  totalBudget: z.string().min(1),
  /** Where the money goes, with percentages and rationale. */
  allocations: z
    .array(
      z.object({
        item: z.string().min(1),
        share: z.string().min(1),
        rationale: z.string().min(1),
      }),
    )
    .min(2)
    .max(6),
  /** Cheaper levers to pull before scaling spend. */
  notes: z.string().min(1),
});

export const KpiSchema = z.object({
  /** The metric being tracked. */
  metric: z.string().min(1),
  /** Target value/range for the timeframe. */
  target: z.string().min(1),
  /** How it connects to the objective. */
  why: z.string().min(1),
  /** How to measure it (tool/step). */
  measurement: z.string().min(1),
});

// ─── Full strategy output ──────────────────────────────────────────────────────

export const MarketingStrategyOutputSchema = z.object({
  objective: StrategyObjectiveSchema,
  audience: StrategyAudienceSchema,
  positioning: StrategyPositioningSectionSchema,
  offer: StrategyOfferSchema,
  channels: z.array(ChannelRecommendationSchema).min(3).max(8),
  contentPillars: z.array(ContentPillarSchema).min(2).max(5),
  campaigns: z.array(CampaignSchema).min(1).max(4),
  budget: BudgetAllocationSchema,
  kpis: z.array(KpiSchema).min(3).max(6),
});

export type MarketingStrategyOutput = z.infer<typeof MarketingStrategyOutputSchema>;

export const StrategyRequestSchema = z.object({
  organizationId: z.string().trim().min(1).optional(),
});

export type StrategyRequest = z.infer<typeof StrategyRequestSchema>;

// ─── Evidence trail (Learning Loop) ───────────────────────────────────────────

export const StrategyEvidenceSchema = z.object({
  brainFacts: z.array(z.string()),
  positioningId: z.string().optional(),
  brandBookId: z.string().optional(),
  personaIds: z.array(z.string()),
  reportIds: z.array(z.string()),
  auditIds: z.array(z.string()),
  historyIds: z.array(z.string()),
  model: z.string().optional(),
});

export type StrategyEvidence = z.infer<typeof StrategyEvidenceSchema>;
