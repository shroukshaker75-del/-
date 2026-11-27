import { z } from "zod";

// ─── Feature 30: Competitor Intelligence — snapshot field schemas ─────────────
// Structured JSON shapes persisted on CompetitorSnapshot. All optional except
// the basic competitor linkage so partial/intro-level snapshots are valid.

export const PostingFrequencySchema = z.object({
  postsPerWeek: z.number().nullable().optional(),
  period: z.string().max(80).nullable().optional(),
  source: z.string().max(40).nullable().optional(),
});
export type PostingFrequency = z.infer<typeof PostingFrequencySchema>;

export const ContentTypeShareSchema = z.object({
  type: z.string().max(120),
  percentage: z.number().min(0).max(100),
  examples: z.array(z.string().max(300)).optional().nullable(),
});
export type ContentTypeShare = z.infer<typeof ContentTypeShareSchema>;

export const ContentTypesSchema = z.array(ContentTypeShareSchema);

export const TopPostSchema = z.object({
  title: z.string().max(500),
  url: z.string().max(2000).optional().nullable(),
  type: z.string().max(120).optional().nullable(),
  engagement: z.number().optional().nullable(),
  date: z.string().max(80).optional().nullable(),
});
export type TopPost = z.infer<typeof TopPostSchema>;

export const TopPostsSchema = z.array(TopPostSchema);

export const EngagementSchema = z.object({
  followers: z.number().nullable().optional(),
  likes: z.number().nullable().optional(),
  comments: z.number().nullable().optional(),
  shares: z.number().nullable().optional(),
  growthRate: z.number().nullable().optional(),
});
export type Engagement = z.infer<typeof EngagementSchema>;

export const CompetitorProductSchema = z.object({
  name: z.string().max(300),
  description: z.string().max(800).optional().nullable(),
  priceRange: z.string().max(200).optional().nullable(),
});
export type CompetitorProduct = z.infer<typeof CompetitorProductSchema>;

export const ProductsSchema = z.array(CompetitorProductSchema);

export const PricingSchema = z.object({
  model: z.string().max(80).optional().nullable(),
  range: z.string().max(200).optional().nullable(),
  tiers: z.array(z.string().max(300)).optional().nullable(),
});
export type Pricing = z.infer<typeof PricingSchema>;

export const OfferSchema = z.object({
  type: z.string().max(120),
  description: z.string().max(500).optional().nullable(),
  estimatedValue: z.string().max(120).optional().nullable(),
});
export type Offer = z.infer<typeof OfferSchema>;

export const OffersSchema = z.array(OfferSchema);

export const MessagingSchema = z.object({
  themes: z.array(z.string().max(300)).optional().nullable(),
  tone: z.string().max(200).optional().nullable(),
  keyMessages: z.array(z.string().max(500)).optional().nullable(),
});
export type Messaging = z.infer<typeof MessagingSchema>;

export const ThemesSchema = z.object({
  emerging: z.array(z.string().max(300)).optional().nullable(),
  consistent: z.array(z.string().max(300)).optional().nullable(),
  trending: z.array(z.string().max(300)).optional().nullable(),
});
export type Themes = z.infer<typeof ThemesSchema>;

export const AiInsightSchema = z.object({
  text: z.string(),
});
export type AiInsight = z.infer<typeof AiInsightSchema>;

// ─── Strict LLM output schema ─────────────────────────────────────────────────
// This is the exact shape the LLM worker asks Gemini for, and what the gateway
// validates the raw model output against before the value is tidied and stored.
export const CompetitorSnapshotOutputSchema = z.object({
  platform: z.string().max(40).nullable().optional(),
  postingFrequency: z
    .object({
      postsPerWeek: z.number().nullable().optional(),
      period: z.string().max(80).nullable().optional(),
      source: z.string().max(40).nullable().optional(),
    })
    .nullable()
    .optional(),
  contentTypes: z
    .array(
      z.object({
        type: z.string().max(120),
        percentage: z.number().min(0).max(100),
        examples: z.array(z.string().max(300)).optional().nullable(),
      }),
    )
    .nullable()
    .optional(),
  topPosts: z
    .array(
      z.object({
        title: z.string().max(500),
        url: z.string().max(2000).nullable().optional(),
        type: z.string().max(120).nullable().optional(),
        engagement: z.number().nullable().optional(),
        date: z.string().max(80).nullable().optional(),
      }),
    )
    .nullable()
    .optional(),
  engagement: z
    .object({
      followers: z.number().nullable().optional(),
      likes: z.number().nullable().optional(),
      comments: z.number().nullable().optional(),
      shares: z.number().nullable().optional(),
      growthRate: z.number().nullable().optional(),
    })
    .nullable()
    .optional(),
  products: z
    .array(
      z.object({
        name: z.string().max(300),
        description: z.string().max(800).nullable().optional(),
        priceRange: z.string().max(200).nullable().optional(),
      }),
    )
    .nullable()
    .optional(),
  pricing: z
    .object({
      model: z.string().max(80).nullable().optional(),
      range: z.string().max(200).nullable().optional(),
      tiers: z.array(z.string().max(300)).nullable().optional(),
    })
    .nullable()
    .optional(),
  offers: z
    .array(
      z.object({
        type: z.string().max(120),
        description: z.string().max(500).nullable().optional(),
        estimatedValue: z.string().max(120).nullable().optional(),
      }),
    )
    .nullable()
    .optional(),
  messaging: z
    .object({
      themes: z.array(z.string().max(300)).nullable().optional(),
      tone: z.string().max(200).nullable().optional(),
      keyMessages: z.array(z.string().max(500)).nullable().optional(),
    })
    .nullable()
    .optional(),
  themes: z
    .object({
      emerging: z.array(z.string().max(300)).nullable().optional(),
      consistent: z.array(z.string().max(300)).nullable().optional(),
      trending: z.array(z.string().max(300)).nullable().optional(),
    })
    .nullable()
    .optional(),
  aiInsight: z
    .object({
      text: z.string().max(2000),
    })
    .nullable()
    .optional(),
  confidence: z.number().min(0).max(1).nullable().optional(),
});

// ─── Full snapshot payload ────────────────────────────────────────────────────

export const CompetitorSnapshotDataSchema = z.object({
  platform: z.string().max(40).nullable().optional(),
  postingFrequency: PostingFrequencySchema.optional().nullable(),
  contentTypes: ContentTypesSchema.optional().nullable(),
  topPosts: TopPostsSchema.optional().nullable(),
  engagement: EngagementSchema.optional().nullable(),
  products: ProductsSchema.optional().nullable(),
  pricing: PricingSchema.optional().nullable(),
  offers: OffersSchema.optional().nullable(),
  messaging: MessagingSchema.optional().nullable(),
  themes: ThemesSchema.optional().nullable(),
  aiInsight: AiInsightSchema.optional().nullable(),
  confidence: z.number().min(0).max(1).optional().nullable(),
});
export type CompetitorSnapshotData = z.infer<typeof CompetitorSnapshotDataSchema>;

/** Trim empty values so an intro-level snapshot stores nulls, not empties. */
export function tidySnapshot(data: CompetitorSnapshotData): CompetitorSnapshotData {
  const out: CompetitorSnapshotData = { ...data };
  for (const key of [
    "postingFrequency",
    "contentTypes",
    "topPosts",
    "engagement",
    "products",
    "pricing",
    "offers",
    "messaging",
    "themes",
  ] as const) {
    if (out[key] === undefined || out[key] === null) continue;
    const json = JSON.stringify(out[key]);
    const isEmpty =
      json === "[]" || json === "{}" || json === `{"postsPerWeek":null,"period":null,"source":null}`;
    if (isEmpty) out[key] = null;
  }
  return out;
}