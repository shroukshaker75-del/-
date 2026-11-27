"use client";

import { useCallback, useMemo } from "react";
import { useMarketingForm, type MarketingFormState } from "@/features/business-brain/hooks/use-marketing-form";

export interface CompetitorFormState extends MarketingFormState {
  name: string;
  websiteUrl: string;
  products: string;
  pricing: string;
  socialAccounts: string;
  strengths: string;
  weaknesses: string;
  positioning: string;
}

export const emptyCompetitorForm: CompetitorFormState = {
  name: "",
  websiteUrl: "",
  products: "",
  pricing: "",
  socialAccounts: "",
  strengths: "",
  weaknesses: "",
  positioning: "",
};

function toArray(value: string): string[] | undefined {
  const arr = value.split(",").map((s) => s.trim()).filter(Boolean);
  return arr.length > 0 ? arr : undefined;
}

// socialAccounts as key:value records, e.g. "instagram:url, linkedin:url"
function toRecord(value: string): Record<string, string> | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const record: Record<string, string> = {};
  for (const pair of trimmed.split(",")) {
    const [k, ...rest] = pair.split(":");
    const key = k?.trim();
    if (key) record[key] = rest.join(":").trim();
  }
  return Object.keys(record).length > 0 ? record : undefined;
}

// pricing as key:value records, e.g. "plan:price, monthly:$99"
function toPricing(value: string): Record<string, string> | undefined {
  return toRecord(value);
}

export function toCompetitorPayload(form: CompetitorFormState) {
  return {
    name: form.name,
    websiteUrl: form.websiteUrl,
    products: toArray(form.products),
    pricing: toPricing(form.pricing),
    socialAccounts: toRecord(form.socialAccounts),
    strengths: toArray(form.strengths),
    weaknesses: toArray(form.weaknesses),
    positioning: form.positioning,
  };
}

export const COMPETITOR_AUTOFILL_FIELDS = [
  "name",
  "products",
  "pricing",
  "strengths",
  "weaknesses",
  "positioning",
  // websiteUrl and socialAccounts are deliberately absent: a hallucinated URL or
  // handle sends the user to a different business entirely. The prompt builder
  // excludes them too, so this is belt and braces.
] as const satisfies readonly (keyof CompetitorFormState & string)[];

export function useCompetitorForm(
  onSubmit: (body: ReturnType<typeof toCompetitorPayload>) => Promise<void>,
) {
  const save = useCallback(
    (values: CompetitorFormState) => onSubmit(toCompetitorPayload(values)),
    [onSubmit],
  );

  const form = useMarketingForm<CompetitorFormState>({
    initialValues: emptyCompetitorForm,
    onSubmit: save,
    autofillErrorMessage: "We couldn't fill this in. Try again in a moment.",
  });

  const runAutofill = useCallback(
    () =>
      form.autofill({
        entity: "competitor",
        fields: COMPETITOR_AUTOFILL_FIELDS,
        seeds: {
          name: form.values.name || undefined,
          description: form.values.positioning || undefined,
        },
      }),
    [form.autofill, form.values.name, form.values.positioning],
  );

  return {
    form: form.values,
    set: form.set,
    submitting: form.submitting,
    error: form.error,
    errorDetail: form.errorDetail,
    handleSubmit: form.handleSubmit,
    reset: form.reset,
    autofill: runAutofill,
    autofilling: form.autofilling,
    autofillError: form.autofillError,
    autofillNotes: form.autofillNotes,
    filledFields: useMemo(() => [...form.aiFilled], [form.aiFilled]),
    canUndoAutofill: form.canUndoAutofill,
    undoAutofill: form.undoAutofill,
  };
}
