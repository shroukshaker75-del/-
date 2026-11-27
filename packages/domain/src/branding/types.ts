import { z } from "zod";

// ─── Canonical types for the Branding System ───────────────────────────────
// Two generators: brand name ideas (for new businesses/products/services) and
// the Brand Book (persistent identity every future generation follows).

// ─── Brand Name Generator ─────────────────────────────────────────────────────

export const BrandNameIdeaSchema = z.object({
  /** The name itself, short and memorable. */
  name: z.string().min(1).max(60),
  /** What the name means / evokes / how it was constructed. */
  meaning: z.string().min(1),
  /** One-sentence positioning this name supports. */
  positioning: z.string().min(1),
  /** Domain suggestions (.com/.co/.shop etc.) — informational only. */
  domainSuggestions: z.array(z.string().min(1)).min(2).max(6),
  /** Social handle suggestions (lowercase, no @) — informational only. */
  socialHandleSuggestions: z.array(z.string().min(1)).min(2).max(6),
});

export type BrandNameIdea = z.infer<typeof BrandNameIdeaSchema>;

export const BrandNamesOutputSchema = z.object({
  names: z.array(BrandNameIdeaSchema).min(3).max(6),
});

export type BrandNamesOutput = z.infer<typeof BrandNamesOutputSchema>;

// What the name is for: the business itself or a specific product/service line.
export const BRAND_NAME_TARGETS = ["business", "product", "service"] as const;
export type BrandNameTarget = (typeof BRAND_NAME_TARGETS)[number];

export const BrandNameRequestSchema = z.object({
  /** What this name is for. Defaults to the whole business. */
  target: z.enum(BRAND_NAME_TARGETS).default("business"),
  /** Free-text description of the thing being named (required for product/service). */
  description: z.string().trim().max(1000).optional(),
  /** How many name ideas to generate (3-6). */
  count: z.number().int().min(3).max(6).default(4),
  organizationId: z.string().trim().min(1).optional(),
});

export type BrandNameRequest = z.infer<typeof BrandNameRequestSchema>;

// ─── Brand Book ───────────────────────────────────────────────────────────────

/** Text-based logo concept: full creative direction for a designer (or a future
 *  image model) to execute. No images are generated at this stage. */
export const LogoConceptSchema = z.object({
  /** Concept name, e.g. "The Stamped Monogram". */
  name: z.string().min(1),
  /** The symbol/mark idea and its metaphor. */
  symbol: z.string().min(1),
  /** Wordmark treatment (type style, weight, spacing). */
  wordmark: z.string().min(1),
  /** How the mark is constructed (geometry, craft cues, details). */
  construction: z.string().min(1),
  /** Where/how it is used (primary, stacked, favicon…). */
  usage: z.string().min(1),
});

export type LogoConcept = z.infer<typeof LogoConceptSchema>;

export const ColorSwatchSchema = z.object({
  /** Role: primary, secondary, accent, background, text… */
  role: z.string().min(1),
  /** Human name, e.g. "Burnished Tan". */
  name: z.string().min(1),
  hex: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Must be a 6-digit hex color"),
  /** What this color is for and why it fits. */
  rationale: z.string().min(1),
});

export type ColorSwatch = z.infer<typeof ColorSwatchSchema>;

export const TypographySchema = z.object({
  /** Primary typeface for headings + why. */
  headingFont: z.string().min(1),
  headingRationale: z.string().min(1),
  /** Primary typeface for body + why. */
  bodyFont: z.string().min(1),
  /** Free/Google-font availability note. */
  availability: z.string().min(1),
  /** Pairing/usage rules (sizes, weights, hierarchy). */
  usage: z.string().min(1),
});

export type Typography = z.infer<typeof TypographySchema>;

export const BrandBookOutputSchema = z.object({
  /** 3-4 text-based logo concepts. */
  logoConcepts: z.array(LogoConceptSchema).min(3).max(4),
  /** 5-7 colors with hex values. */
  colorPalette: z.array(ColorSwatchSchema).min(5).max(7),
  typography: TypographySchema,
  /** Overall visual direction (2-3 sentences). */
  visualDirection: z.string().min(1),
  /** Photography style direction. */
  photographyStyle: z.string().min(1),
  /** Icon style direction. */
  iconStyle: z.string().min(1),
  /** Graphic style direction (patterns, borders, textures). */
  graphicStyle: z.string().min(1),
  // Brand guidelines:
  voice: z.string().min(1),
  tone: z.string().min(1),
  dos: z.array(z.string().min(1)).min(3).max(8),
  donts: z.array(z.string().min(1)).min(3).max(8),
  imagery: z.string().min(1),
  layouts: z.string().min(1),
  messaging: z.string().min(1),
});

export type BrandBookOutput = z.infer<typeof BrandBookOutputSchema>;

export const BrandBookRequestSchema = z.object({
  organizationId: z.string().trim().min(1).optional(),
});

export type BrandBookRequest = z.infer<typeof BrandBookRequestSchema>;

// ─── Evidence trail (Learning Loop) ───────────────────────────────────────────

export const BrandingEvidenceSchema = z.object({
  /** Brain facts that fed the generation. */
  brainFacts: z.array(z.string()),
  /** Approved positioning id the book/names build on, when present. */
  positioningId: z.string().optional(),
  /** Which model produced the output (for reproducibility). */
  model: z.string().optional(),
});

export type BrandingEvidence = z.infer<typeof BrandingEvidenceSchema>;
