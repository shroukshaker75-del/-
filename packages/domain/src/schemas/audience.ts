import { z } from "zod";
import { buildSuggestBusinessContext } from "./suggest-context";

// ─── Audience ─────────────────────────────────────────────────────────────────

export const AudienceSchema = z.object({
  id: z.string().min(1),
  organizationId: z.string().min(1),
  businessBrainId: z.string().min(1),
  name: z.string().min(1, "Segment name is required").max(200),
  description: z.string().max(2000).nullable().optional(),
  ageMin: z.number().int().min(0).max(120).nullable().optional(),
  ageMax: z.number().int().min(0).max(120).nullable().optional(),
  locations: z.array(z.string().max(200)).optional().nullable(),
  gender: z.array(z.string().max(100)).optional().nullable(),
  interests: z.array(z.string().max(300)).optional().nullable(),
  incomeRange: z.string().max(200).nullable().optional(),
  problems: z.array(z.string().max(500)).optional().nullable(),
  goals: z.array(z.string().max(500)).optional().nullable(),
  objections: z.array(z.string().max(500)).optional().nullable(),
  buyingBehavior: z.string().max(500).nullable().optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type Audience = z.infer<typeof AudienceSchema>;

// Input schema for create/update (no id/createdAt/updatedAt/businessBrainId)
export const AudienceInputSchema = z.object({
  name: z.string().min(1, "Segment name is required").max(200),
  description: z.string().max(2000).optional().or(z.literal("")),
  ageMin: z.coerce.number().int().min(0).max(120).optional(),
  ageMax: z.coerce.number().int().min(0).max(120).optional(),
  locations: z.array(z.string().max(200)).optional(),
  gender: z.array(z.string().max(100)).optional(),
  interests: z.array(z.string().max(300)).optional(),
  incomeRange: z.string().max(200).optional().or(z.literal("")),
  problems: z.array(z.string().max(500)).optional(),
  goals: z.array(z.string().max(500)).optional(),
  objections: z.array(z.string().max(500)).optional(),
  buyingBehavior: z.string().max(500).optional().or(z.literal("")),
});

export type AudienceInput = z.infer<typeof AudienceInputSchema>;

// ─── Audience suggestions ───────────────────────────────────────────────────
// One suggestion = a customer group worth tracking, with the specific problem
// that makes them buy. Problems are the valuable half: a segment without a
// named pain is a demographic, not a market.
export const AudienceSuggestionSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().min(1).max(1000),
  problems: z.array(z.string().min(1).max(300)).min(1).max(5),
  reason: z.string().min(1).max(300),
});

export type AudienceSuggestion = z.infer<typeof AudienceSuggestionSchema>;

export const AudienceSuggestionsSchema = z.object({
  suggestions: z.array(AudienceSuggestionSchema).min(1).max(8),
});

export type AudienceSuggestions = z.infer<typeof AudienceSuggestionsSchema>;

/**
 * Prompt for customer discovery: which groups should THIS business sell to.
 * Already-tracked customers are listed as do-not-repeat, so the model hunts
 * adjacent or underserved segments instead of rephrasing what exists.
 */
export function buildAudienceSuggestionsPrompt(brain: unknown): string {
  return [
    "You help a small-business owner find customer groups worth selling to.",
    "",
    "=== THE BUSINESS (everything known — use all of it) ===",
    buildSuggestBusinessContext(brain),
    "",
    "Propose 5 customer groups this business should track. Rules:",
    "- Each group is specific (who they are + what situation they are in), not",
    '  a demographic ("women 25-40").',
    "- Problems name the concrete pain that makes them buy THIS business's",
    "  offers above — quote the offer it connects to.",
    "- Never repeat a group under 'Customers already tracked'; go adjacent",
    "  (a neighbor niche) or underserved (a pain rivals ignore).",
    "- Plain language, JSON strings only.",
    "",
    "Respond with STRICT JSON only. No markdown, no code fences. Shape:",
    '{ "suggestions": [{ "name": "<group>", "description": "<who + situation, 1-2 sentences>", "problems": ["<pain 1>", "<pain 2>"], "reason": "<why winnable, one line>" }] }',
  ].join("\n");
}
