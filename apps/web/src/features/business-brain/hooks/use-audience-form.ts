"use client";

import { useCallback, useMemo } from "react";
import {
  useMarketingForm,
  type MarketingFormState,
} from "@/features/business-brain/hooks/use-marketing-form";

export interface AudienceFormState extends MarketingFormState {
  name: string;
  description: string;
  ageMin: string;
  ageMax: string;
  locations: string;
  gender: string;
  interests: string;
  incomeRange: string;
  problems: string;
  goals: string;
  objections: string;
  buyingBehavior: string;
}

export const emptyAudienceForm: AudienceFormState = {
  name: "",
  description: "",
  ageMin: "",
  ageMax: "",
  locations: "",
  gender: "",
  interests: "",
  incomeRange: "",
  problems: "",
  goals: "",
  objections: "",
  buyingBehavior: "",
};

/**
 * Every field the AI may suggest for an audience.
 *
 * Kept as a plain list rather than derived from the form type so the prompt
 * contract is greppable and so adding a form field does not silently hand the
 * model a new key. The route drops anything not in this list, so a stale
 * entry degrades to "that field just stays blank" rather than a broken form.
 */
export const AUDIENCE_AUTOFILL_FIELDS = [
  "name",
  "description",
  "ageMin",
  "ageMax",
  "locations",
  "gender",
  "interests",
  "incomeRange",
  "problems",
  "goals",
  "objections",
  "buyingBehavior",
] as const satisfies readonly (keyof AudienceFormState & string)[];

function toArray(value: string): string[] | undefined {
  const arr = value.split(",").map((s) => s.trim()).filter(Boolean);
  return arr.length > 0 ? arr : undefined;
}

export function toAudiencePayload(form: AudienceFormState) {
  return {
    name: form.name,
    description: form.description,
    ageMin: form.ageMin ? Number(form.ageMin) : undefined,
    ageMax: form.ageMax ? Number(form.ageMax) : undefined,
    locations: toArray(form.locations),
    gender: toArray(form.gender),
    interests: toArray(form.interests),
    incomeRange: form.incomeRange,
    problems: toArray(form.problems),
    goals: toArray(form.goals),
    objections: toArray(form.objections),
    buyingBehavior: form.buyingBehavior,
  };
}

/**
 * The audience form, built on the shared marketing form hook so it gets
 * autofill, undo, and the same error handling as the other Brain forms.
 *
 * Payload shaping (comma-separated text → typed arrays, numeric age ranges)
 * stays here rather than in the shared hook, because it is audience-specific
 * and the save endpoint still owns its own validation.
 */
export function useAudienceForm(
  onSubmit: (body: ReturnType<typeof toAudiencePayload>) => Promise<void>,
) {
  const save = useCallback(
    (values: AudienceFormState) => onSubmit(toAudiencePayload(values)),
    [onSubmit],
  );

  const form = useMarketingForm<AudienceFormState>({
    initialValues: emptyAudienceForm,
    onSubmit: save,
    autofillErrorMessage: "We couldn't fill this in. Try again in a moment.",
  });

  /**
   * Seeds are the two visible inputs. Sending them lets the model build on the
   * user's own words instead of guessing from the Business Brain alone, and
   * the hook still refuses to overwrite them.
   */
  const runAutofill = useCallback(
    () =>
      form.autofill({
        entity: "audience",
        fields: AUDIENCE_AUTOFILL_FIELDS,
        seeds: {
          name: form.values.name || undefined,
          description: form.values.description || undefined,
        },
      }),
    [form.autofill, form.values.name, form.values.description],
  );

  const filledFields = useMemo(
    () => [...form.aiFilled],
    [form.aiFilled],
  );

  return {
    form: form.values,
    set: form.set,
    submitting: form.submitting,
    error: form.error,
    handleSubmit: form.handleSubmit,
    reset: form.reset,
    autofill: runAutofill,
    autofilling: form.autofilling,
    autofillError: form.autofillError,
    autofillNotes: form.autofillNotes,
    filledFields,
    canUndoAutofill: form.canUndoAutofill,
    undoAutofill: form.undoAutofill,
  };
}
