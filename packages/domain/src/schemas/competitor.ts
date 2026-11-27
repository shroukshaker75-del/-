import { z } from "zod";
import { buildSuggestBusinessContext } from "./suggest-context";

// ─── Competitor ───────────────────────────────────────────────────────────────

// A JSON-compatible value type that satisfies Prisma's Json input.
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

export const CompetitorSchema = z.object({
  id: z.string().min(1),
  organizationId: z.string().min(1),
  businessBrainId: z.string().min(1),
  name: z.string().min(1, "Competitor name is required").max(200),
  websiteUrl: z.string().max(2000).nullable().optional(),
  products: z.array(z.string().max(500)).optional().nullable(),
  pricing: z.record(z.string(), jsonValueSchema).optional().nullable(),
  socialAccounts: z.record(z.string(), z.string()).optional().nullable(),
  strengths: z.array(z.string().max(500)).optional().nullable(),
  weaknesses: z.array(z.string().max(500)).optional().nullable(),
  positioning: z.string().max(1000).nullable().optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type Competitor = z.infer<typeof CompetitorSchema>;

// Input schema for create/update (no id/createdAt/updatedAt/businessBrainId)
export const CompetitorInputSchema = z.object({
  name: z.string().min(1, "Competitor name is required").max(200),
  websiteUrl: z.string().max(2000).optional().or(z.literal("")),
  products: z.array(z.string().max(500)).optional(),
  pricing: z.record(z.string(), jsonValueSchema).optional(),
  socialAccounts: z.record(z.string(), z.string()).optional(),
  strengths: z.array(z.string().max(500)).optional(),
  weaknesses: z.array(z.string().max(500)).optional(),
  positioning: z.string().max(1000).optional().or(z.literal("")),
});

export type CompetitorInput = z.infer<typeof CompetitorInputSchema>;

// ─── Competitor suggestions ─────────────────────────────────────────────────
// One AI suggestion = a rival the business actually fights with for customers,
// plus why. Names must be REAL companies the model knows — an invented rival
// is worse than none, because the user can one-click it into their records.
export const CompetitorSuggestionSchema = z.object({
  name: z.string().min(1).max(200),
  positioning: z.string().max(500),
  reason: z.string().max(300),
});

export type CompetitorSuggestion = z.infer<typeof CompetitorSuggestionSchema>;

export const CompetitorSuggestionsSchema = z.object({
  suggestions: z.array(CompetitorSuggestionSchema).min(1).max(10),
});

export type CompetitorSuggestions = z.infer<typeof CompetitorSuggestionsSchema>;

/**
 * Prompt for rival discovery: who does THIS business fight with for customers.
 * Business context is the subject (unlike autofill, where the competitor is);
 * the model answers with known real companies, never invented names.
 */
export function buildCompetitorSuggestionsPrompt(brain: unknown): string {
  return [
    "You help a small-business owner map their competitive landscape.",
    "",
    "=== THE BUSINESS (everything known — use all of it) ===",
    buildSuggestBusinessContext(brain),
    "",
    "List 6 real, well-known companies this business competes with for customers.",
    "Rules:",
    "- REAL companies only — names you genuinely know. Never invent a company.",
    "- Each gets a one-line positioning (what they are known for) and a reason",
    "  that ties to THIS business's offers and customers above — not a generic",
    "  reason that would fit any business.",
    "- Plain language, under 25 words per value, JSON strings only.",
    "",
    "Respond with STRICT JSON only. No markdown, no code fences. Shape:",
    '{ "suggestions": [{ "name": "<company>", "positioning": "<one line>", "reason": "<one line>" }] }',
  ].join("\n");
}
