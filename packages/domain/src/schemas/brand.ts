import { z } from "zod";
import { buildSuggestBusinessContext } from "./suggest-context";

// ─── Brand ────────────────────────────────────────────────────────────────────

export const BrandSchema = z.object({
  id: z.string().min(1),
  organizationId: z.string().min(1),
  businessBrainId: z.string().min(1),
  brandName: z.string().max(200).nullable().optional(),
  logoUrl: z.string().max(2000).nullable().optional(),
  colors: z.record(z.string(), z.string()).optional().nullable(),
  fonts: z.record(z.string(), z.string()).optional().nullable(),
  tone: z.string().max(500).nullable().optional(),
  voice: z.string().max(500).nullable().optional(),
  positioning: z.string().max(1000).nullable().optional(),
  tagline: z.string().max(300).nullable().optional(),
  visualStyle: z.string().max(500).nullable().optional(),
  forbiddenTerms: z.array(z.string().max(200)).optional().nullable(),
  preferredTerminology: z.array(z.string().max(200)).optional().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type Brand = z.infer<typeof BrandSchema>;

// Input schema for create/update (no id/createdAt/updatedAt/businessBrainId)
export const BrandInputSchema = z.object({
  brandName: z.string().max(200).optional().or(z.literal("")),
  logoUrl: z.string().max(2000).optional().or(z.literal("")),
  colors: z.record(z.string(), z.string()).optional(),
  fonts: z.record(z.string(), z.string()).optional(),
  tone: z.string().max(500).optional().or(z.literal("")),
  voice: z.string().max(500).optional().or(z.literal("")),
  positioning: z.string().max(1000).optional().or(z.literal("")),
  tagline: z.string().max(300).optional().or(z.literal("")),
  visualStyle: z.string().max(500).optional().or(z.literal("")),
  forbiddenTerms: z.array(z.string().max(200)).optional(),
  preferredTerminology: z.array(z.string().max(200)).optional(),
});

export type BrandInput = z.infer<typeof BrandInputSchema>;

// ─── Brand angle suggestions ────────────────────────────────────────────────
// One suggestion = a specific, ownable way to say what the business is.
// "Ownable" is the whole point: generic claims ("quality service", "we care")
// are true of every competitor too, so each angle must hang off a concrete
// fact from the Business Brain that rivals cannot copy-paste.
export const BrandAngleSuggestionSchema = z.object({
  tagline: z.string().min(1).max(100),
  positioning: z.string().min(1).max(500),
  differentiator: z.string().min(1).max(300),
  voice: z.string().min(1).max(200),
});

export type BrandAngleSuggestion = z.infer<typeof BrandAngleSuggestionSchema>;

export const BrandAngleSuggestionsSchema = z.object({
  suggestions: z.array(BrandAngleSuggestionSchema).min(1).max(6),
});

export type BrandAngleSuggestions = z.infer<typeof BrandAngleSuggestionsSchema>;

/**
 * Prompt for ownable brand angles: specific claims rooted in THIS business's
 * facts (what it sells, who it serves, how it delivers), framed so a big
 * generic competitor cannot make the same claim.
 */
export function buildBrandAngleSuggestionsPrompt(brain: unknown): string {
  return [
    "You help a small-business owner find brand language no big competitor can steal.",
    "",
    "=== THE BUSINESS (everything known — every angle must hang off a fact here) ===",
    buildSuggestBusinessContext(brain),
    "",
    "Propose 4 distinct brand angles. Each angle is one complete alternative: a",
    "tagline (under 8 words), a positioning (how they describe the business to",
    "a customer, one or two sentences), the differentiator (the concrete fact",
    "that makes this claim uncopyable — a niche served, a method, a guarantee,",
    "a price shape), and the voice (how it sounds, e.g. plain-spoken).",
    "Rules:",
    "- Every claim must hang off a fact above. Never write generic praise like",
    '  "quality", "passion" or "we care" — a big rival can say those too.',
    "- The 4 angles must genuinely differ (price fighter vs. specialist vs.",
    "  speed vs. warmth), not rephrase each other.",
    "- Plain language, JSON strings only.",
    "",
    "Respond with STRICT JSON only. No markdown, no code fences. Shape:",
    '{ "suggestions": [{ "tagline": "<under 8 words>", "positioning": "<1-2 sentences>", "differentiator": "<the uncopyable fact>", "voice": "<how it sounds>" }] }',
  ].join("\n");
}
