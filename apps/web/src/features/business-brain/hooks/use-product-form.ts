"use client";

import { useCallback, useMemo } from "react";
import { useMarketingForm, type MarketingFormState } from "@/features/business-brain/hooks/use-marketing-form";

export interface ProductFormState extends MarketingFormState {
  name: string;
  description: string;
  price: string;
  cost: string;
  margin: string;
  features: string;
  benefits: string;
  targetCustomer: string;
}

export const emptyProductForm: ProductFormState = {
  name: "",
  description: "",
  price: "",
  cost: "",
  margin: "",
  features: "",
  benefits: "",
  targetCustomer: "",
};

export function toProductPayload(form: ProductFormState) {
  return {
    name: form.name,
    description: form.description,
    price: form.price ? Number(form.price) : undefined,
    cost: form.cost ? Number(form.cost) : undefined,
    margin: form.margin ? Number(form.margin) : undefined,
    features: form.features
      ? form.features.split(",").map((s) => s.trim()).filter(Boolean)
      : undefined,
    benefits: form.benefits
      ? form.benefits.split(",").map((s) => s.trim()).filter(Boolean)
      : undefined,
    targetCustomer: form.targetCustomer,
  };
}

export const PRODUCT_AUTOFILL_FIELDS = [
  "name",
  "description",
  "price",
  "cost",
  "margin",
  "features",
  "benefits",
  "targetCustomer",
] as const satisfies readonly (keyof ProductFormState & string)[];

export function useProductForm(
  onSubmit: (body: ReturnType<typeof toProductPayload>) => Promise<void>,
) {
  const save = useCallback(
    (values: ProductFormState) => onSubmit(toProductPayload(values)),
    [onSubmit],
  );

  const form = useMarketingForm<ProductFormState>({
    initialValues: emptyProductForm,
    onSubmit: save,
    autofillErrorMessage: "We couldn't fill this in. Try again in a moment.",
  });

  const runAutofill = useCallback(
    () =>
      form.autofill({
        entity: "product",
        fields: PRODUCT_AUTOFILL_FIELDS,
        seeds: {
          name: form.values.name || undefined,
          description: form.values.description || undefined,
          whatYouSell: form.values.description || undefined,
        },
      }),
    [form.autofill, form.values.name, form.values.description],
  );

  return {
    form: form.values,
    set: form.set,
    submitting: form.submitting,
    error: form.error,
    // The full server description when the failure came from the API, so the
    // form can render the title, guidance and action link instead of a bare
    // sentence.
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
