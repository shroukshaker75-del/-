import { z } from "zod";

// ─── Canonical types for the Customer Persona Engine ───────────────────────
// Shared by the web API route, the background worker, and the persona engine.

// ─── Persona generation output ────────────────────────────────────────────────

export const PersonaSchema = z.object({
  /** Short archetype name, e.g. "Budget-conscious student". */
  name: z.string().min(1),
  /** One-sentence essence of the persona. */
  tagline: z.string().min(1),
  /** Age band, e.g. "18–24". */
  ageRange: z.string().min(1),
  /** Problems this persona wants solved. */
  pains: z.array(z.string()).min(1),
  /** What they are trying to achieve. */
  goals: z.array(z.string()).min(1),
  /** Buying objections, quoted in the persona's own words where possible. */
  objections: z.array(z.string()).min(1),
  /** Preferred platforms, e.g. ["TikTok", "Instagram"]. */
  platforms: z.array(z.string()).min(1),
  /** How they research and buy (one or two sentences). */
  buyingBehavior: z.string().min(1),
});

export type Persona = z.infer<typeof PersonaSchema>;

export const GeneratedPersonasSchema = z.object({
  personas: z.array(PersonaSchema).min(1).max(6),
});

export type GeneratedPersonas = z.infer<typeof GeneratedPersonasSchema>;

// ─── Persona generation request (API input) ────────────────────────────────────

export const PersonaGenerationRequestSchema = z.object({
  /** How many personas to generate (1–6). */
  count: z.number().int().min(1).max(6).default(3),
  organizationId: z.string().trim().min(1).optional(),
});

export type PersonaGenerationRequest = z.infer<typeof PersonaGenerationRequestSchema>;

// ─── Evidence trail (Learning Loop) ────────────────────────────────────────────

/**
 * How well a generated persona set is actually grounded in real input.
 *
 * The persona prompt will happily fill any gap, so without this the UI cannot
 * distinguish "derived from your customers" from "invented from a business
 * name". Stored alongside the evidence and surfaced in the personas UI.
 */
export const PersonaGroundingSchema = z.object({
  /** "low" means the model had little more than a name and description. */
  confidence: z.enum(["high", "low"]),
  signals: z.object({
    hasBusinessDescription: z.boolean(),
    hasProducts: z.boolean(),
    audienceCount: z.number().int().nonnegative(),
    hasCustomerResearch: z.boolean(),
  }),
  /** Non-fatal problems worth showing the user, e.g. a description that
   *  contradicts the stated industry. */
  warnings: z.array(z.string()),
});

export type PersonaGrounding = z.infer<typeof PersonaGroundingSchema>;

/** Which evidence a persona set was derived from, stored on each row. */
export const PersonaEvidenceSchema = z.object({
  /** Brain facts that fed the generation (audience/product summaries). */
  brainFacts: z.array(z.string()),
  /** MarketReport ids (CUSTOMER-type first) whose findings fed the generation. */
  reportIds: z.array(z.string()),
  /** Which model produced the personas (for reproducibility). */
  model: z.string().optional(),
  /** Quality of the input the model actually had. */
  grounding: PersonaGroundingSchema.optional(),
});

export type PersonaEvidence = z.infer<typeof PersonaEvidenceSchema>;
