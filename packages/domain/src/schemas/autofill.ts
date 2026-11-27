import { z } from "zod";

// ─── Brain autofill ───────────────────────────────────────────────────────────
//
// "AI can guess this" made real. The user answers one or two plain questions
// about a form, and the model returns the remaining fields as form state.
//
// The result is a *form draft*, never a saved record: the route returns this
// object and nothing is written. The user reviews, edits, and only then hits
// the real form's own Save button. That ordering is the whole point — an
// autofill that persists on its own would put unapproved guesses into the
// Business Brain, and everything downstream (personas, content, strategy) is
// derived from there.
//
// Every field that leaves this module is a `string` (comma-separated lists for
// the array columns) so the result drops straight into a controlled form
// without a second mapping step. The form's own submit path is what coerces and
// validates. What the *model* is allowed to send is looser than what the form
// can hold — see `ModelFieldValueSchema` for why that gap is load-bearing.

/** Forms that support autofill. The `entity` doubles as the metering step tag. */
export const AutofillEntitySchema = z.enum([
  "audience",
  "brand",
  "competitor",
  "product",
  "service",
]);

export type AutofillEntity = z.infer<typeof AutofillEntitySchema>;

/**
 * Fields the user must be able to answer without help. The model is told to
 * leave these alone — autofill fills gaps, it does not overwrite the words the
 * user actually typed.
 */
export const AutofillSeedSchema = z.object({
  name: z.string().max(200).optional(),
  description: z.string().max(2000).optional(),
  industry: z.string().max(200).optional(),
  whatYouSell: z.string().max(2000).optional(),
});

export type AutofillSeed = z.infer<typeof AutofillSeedSchema>;

/**
 * POST body. `entity` selects the form, `seeds` are the non-empty answers the
 * user already gave, and `fields` are the field names the calling form can
 * accept — the model is told to return exactly these keys, so an evolving form
 * never receives junk it has nowhere to render.
 */
export const AutofillRequestSchema = z.object({
  entity: AutofillEntitySchema,
  seeds: AutofillSeedSchema.default({}),
  fields: z.array(z.string().min(1).max(60)).min(1).max(30),
});

export type AutofillRequest = z.infer<typeof AutofillRequestSchema>;

/**
 * A model-authored field value. Always a string; a list-shaped field arrives
 * comma-separated and the form splits it. `null` means "no honest answer from
 * what I was given" and the form leaves that input blank rather than showing
 * a guess.
 */
export const AutofillFieldValueSchema = z.string().max(2000).nullable();

/**
 * Response. `values` holds only the requested fields; anything the model
 * declined to answer is absent or null. `notes` is one short sentence the UI
 * can show as "why" — never a paragraph, and never a substitute for the values.
 */
export const AutofillResultSchema = z.object({
  values: z.record(z.string(), AutofillFieldValueSchema).default({}),
  notes: z.string().max(600).optional(),
});

export type AutofillResult = z.infer<typeof AutofillResultSchema>;

/**
 * One field as the *model* may send it, before any form has seen it.
 *
 * The gateway validates the model's JSON against this schema before the route
 * gets a look at it, so a value outside it is a hard `AUTOFILL_FAILED` rather
 * than something the route could normalise. That makes a string-only schema a
 * trap: `ageMin` is a number to any model worth the name, and a list-shaped
 * field often comes back as a real JSON array. Both are ordinary readings of
 * the prompt, and rejecting them killed the whole run — including the fields
 * that *were* fine — over a value the form renders as plain text.
 *
 * The string member is deliberately first: `zodToResponseSchema` walks a union
 * for its first concrete member, so the provider is still handed
 * `{ "type": "string" }` and steered to strings. `pickAutofillFields` folds
 * the rest back to the text the form holds.
 *
 * Objects and nested arrays stay out — there is no sensible reading of
 * `{ a: 1 }` as the contents of a text input.
 */
const ModelFieldValueSchema = z.union([
  z.string().max(2000),
  z.number(),
  z.boolean(),
  z.array(z.union([z.string(), z.number(), z.boolean()])).max(50),
]);

/**
 * Build the response schema for a specific request.
 *
 * A fixed `z.record` cannot be used here: it serialises to
 * `{ "type": "object" }` with no declared properties, which tells the provider
 * it may return an object with *no* fields at all. So the shape is built from
 * the requested field names instead, which is also a stronger contract — the
 * model is constrained to exactly those keys, and `notes` is capped.
 *
 * Every field is nullable and optional so "no honest answer" is a legal
 * response rather than something the model has to paper over with filler.
 */
export function autofillResponseSchema(fields: readonly string[]): z.ZodObject<z.ZodRawShape> {
  const shape: z.ZodRawShape = {};
  for (const field of fields) {
    shape[field] = ModelFieldValueSchema.nullable().optional();
  }
  shape.notes = z.string().max(600).optional();
  return z.object(shape);
}

/**
 * Reduces raw model output to exactly the fields the form asked for.
 *
 * Applied before the result reaches the UI so the contract "you get back only
 * what you requested" holds by construction: a model asked for `["interests"]`
 * that also volunteers `ageMin` cannot smuggle an extra key into a form that
 * has no such input. Blank, whitespace-only, and array values are normalised
 * too — arrays become comma-separated text the form can split, and an empty
 * string is dropped so the input stays genuinely empty rather than showing
 * `""` as if it had been filled.
 */
export function pickAutofillFields(
  values: Record<string, unknown>,
  fields: readonly string[],
): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const field of fields) {
    if (!(field in values)) continue;
    const raw = values[field];
    if (raw === null || raw === undefined) {
      out[field] = null;
      continue;
    }
    const text = Array.isArray(raw) ? raw.join(", ") : String(raw);
    const trimmed = text.trim();
    if (trimmed.length > 0) out[field] = trimmed;
  }
  return out;
}
