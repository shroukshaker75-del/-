import { z } from "zod";

// ─── Canonical types for the Positioning Agent ──────────────────────────────
// Shared by the web API route and the positioning engine.

// ─── Positioning generation output (all seven outputs) ───────────────────────

export const PositioningOutputSchema = z.object({
  /** Unique Value Proposition — the core "why us" sentence. */
  uvp: z.string().min(1),
  /** Positioning statement (for [audience], [brand] is the [category] that [benefit], unlike [competitor]). */
  statement: z.string().min(1),
  /** 3-5 short taglines. */
  taglines: z.array(z.string().min(1)).min(3).max(5),
  /** 3-5 key benefits, written for the customer (not features). */
  keyBenefits: z.array(z.string().min(1)).min(3).max(5),
  /** Reasons to believe — proof points backing the claims. */
  reasonsToBelieve: z.array(z.string().min(1)).min(3).max(5),
  /** Brand promise — one sentence the business commits to. */
  brandPromise: z.string().min(1),
  /** 3-5 differentiators vs. named competitors. */
  differentiators: z.array(z.string().min(1)).min(3).max(5),
});

export type PositioningOutput = z.infer<typeof PositioningOutputSchema>;

/** The seven sections, for atomic regeneration. */
export const POSITIONING_SECTIONS = [
  "uvp",
  "statement",
  "taglines",
  "keyBenefits",
  "reasonsToBelieve",
  "brandPromise",
  "differentiators",
] as const;

export type PositioningSection = (typeof POSITIONING_SECTIONS)[number];

/** Schemas per section (used to validate atomic regenerations). */
export const POSITIONING_SECTION_SCHEMAS: Record<PositioningSection, z.ZodType<unknown>> = {
  uvp: PositioningOutputSchema.pick({ uvp: true }),
  statement: PositioningOutputSchema.pick({ statement: true }),
  taglines: PositioningOutputSchema.pick({ taglines: true }),
  keyBenefits: PositioningOutputSchema.pick({ keyBenefits: true }),
  reasonsToBelieve: PositioningOutputSchema.pick({ reasonsToBelieve: true }),
  brandPromise: PositioningOutputSchema.pick({ brandPromise: true }),
  differentiators: PositioningOutputSchema.pick({ differentiators: true }),
};

// ─── Generation request (API input) ───────────────────────────────────────────

export const PositioningRequestSchema = z.object({
  organizationId: z.string().trim().min(1).optional(),
});

export type PositioningRequest = z.infer<typeof PositioningRequestSchema>;

// ─── Evidence trail (Learning Loop) ───────────────────────────────────────────

export const PositioningEvidenceSchema = z.object({
  /** Brain facts that fed the generation. */
  brainFacts: z.array(z.string()),
  /** COMPETITOR MarketReport ids whose findings fed the generation. */
  reportIds: z.array(z.string()),
  /** MarketingAudit ids used (website evidence). */
  auditIds: z.array(z.string()),
  /** Competitor record names used. */
  competitorNames: z.array(z.string()),
  /** Which model produced the positioning (for reproducibility). */
  model: z.string().optional(),
});

export type PositioningEvidence = z.infer<typeof PositioningEvidenceSchema>;
