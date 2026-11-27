import { z } from "zod";

// ─── Feature 37: Ad creative generator types ──────────────────────────────────
// The AI produces several copy variants for one campaign: different headlines,
// primary texts, descriptions and CTAs so the operator can A/B test. Visuals
// are concepts (media prompt) the Image/Video studio can render later.

export const CreativeVariantSchema = z.object({
  variant: z.string().min(1).max(2),
  format: z.enum(["IMAGE", "VIDEO", "CAROUSEL"]),
  primaryText: z.string().min(1).max(500),
  headline: z.string().min(1).max(120),
  description: z.string().max(300).optional(),
  cta: z.string().max(60).optional(),
  mediaPrompt: z.string().min(1).max(500),
});
export type CreativeVariant = z.infer<typeof CreativeVariantSchema>;

export const CreativeBundleSchema = z.object({
  variants: z.array(CreativeVariantSchema).min(1).max(5),
});
export type CreativeBundle = z.infer<typeof CreativeBundleSchema>;

export interface CreativeContext {
  businessName: string;
  industry: string;
  products: string[];
  websiteUrl?: string;
  campaignType?: string;
  campaignGoal?: string;
  targeting?: string;
  /** Number of variants to generate. */
  count: number;
}

export type GenerateCreatives = (prompt: string, schema: z.ZodType) => Promise<CreativeBundle>;