/**
 * Pure autofill logic, deliberately free of React and of `@/` aliases so it can
 * be unit-tested directly (`node --test`) and reasoned about on its own.
 *
 * The rule that matters lives in `mergeAutofillValues`: autofill fills gaps and
 * never overwrites. The hook in `use-marketing-form.ts` owns the React
 * plumbing; everything here is a value in, value out.
 */

/** Form state is a flat map of string inputs; lists are comma-separated. */
export type MarketingFormState = Record<string, string>;

/** The `POST /api/business-brain/autofill` success body. */
export interface AutofillResult {
  values: Record<string, string | null>;
  notes?: string;
}

export interface AutofillMerge {
  /** The form state after the merge. The same object when nothing changed. */
  values: MarketingFormState;
  /** Field names that received a suggestion, in the order they were requested. */
  filledFields: string[];
}

/**
 * Fold an autofill result into existing form values.
 *
 * Two invariants, and both are the point of the feature:
 * - **Never overwrite.** A field the user has already filled is left alone. The
 *   user's words are the only facts they actually have, so an AI guess may only
 *   fill a gap. This also means a second run can never undo a correction the
 *   user made to an earlier suggestion.
 * - **Never invent.** A `null`, `undefined`, or blank value leaves the input as
 *   it is, so a field the model had no honest answer for stays genuinely empty
 *   instead of showing `""` as though it had been filled.
 *
 * Returns the *same* object reference when nothing changed, so a no-op run is
 * recognisable as a no-op and does not re-render the form.
 */
export function mergeAutofillValues(
  current: MarketingFormState,
  incoming: Record<string, string | null>,
  fields: readonly string[],
): AutofillMerge {
  const filledFields: string[] = [];
  let next: MarketingFormState | null = null;

  for (const field of fields) {
    const value = incoming[field];
    if (value === null || value === undefined) continue;

    const trimmed = typeof value === "string" ? value.trim() : "";
    if (trimmed.length === 0) continue;

    const existing = current[field];
    if (typeof existing === "string" && existing.trim().length > 0) continue;

    if (next === null) next = { ...current };
    // Object.assign rather than `next[field] = value`: the compiler cannot
    // prove `T[keyof T]` is `string` for an open generic, even though every
    // form state here is a flat map of string inputs.
    Object.assign(next, { [field]: trimmed });
    filledFields.push(field);
  }

  return { values: next ?? current, filledFields };
}

/**
 * Turn field names into a human sentence for the confirmation line:
 * `["interests", "goals"]` → "interests and goals".
 */
export function listFieldNames(fields: readonly string[]): string {
  if (fields.length === 0) return "";
  if (fields.length === 1) return fields[0];
  return `${fields.slice(0, -1).join(", ")} and ${fields[fields.length - 1]}`;
}
