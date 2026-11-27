"use client";

import { useCallback, useMemo } from "react";
import {
  toServiceInputCandidate,
  validateServiceForm,
  type ServiceFormValues,
} from "@ai-marketing-os/domain/client";
import { useMarketingForm } from "@/features/business-brain/hooks/use-marketing-form";

export type ServiceFormState = ServiceFormValues;

export const emptyServiceForm: ServiceFormState = {
  name: "",
  description: "",
  price: "",
  benefits: "",
  targetCustomer: "",
  location: "",
  availability: "",
};

export function toServicePayload(form: ServiceFormState) {
  return toServiceInputCandidate(form);
}

export const SERVICE_AUTOFILL_FIELDS = [
  "name",
  "description",
  "price",
  "benefits",
  "targetCustomer",
  "location",
  "availability",
] as const satisfies readonly (keyof ServiceFormState & string)[];

export function useServiceForm(
  onSubmit: (body: ReturnType<typeof toServicePayload>) => Promise<void>,
) {
  const save = useCallback(
    (values: ServiceFormState) => onSubmit(toServicePayload(values)),
    [onSubmit],
  );

  const form = useMarketingForm<ServiceFormState>({
    initialValues: emptyServiceForm,
    onSubmit: save,
    // This form already had client-side validation with per-field messages and
    // focus-on-first-error, so those move onto the shared hook rather than
    // being reimplemented alongside it.
    validate: validateServiceForm,
    validationMessage: "Fix the highlighted fields and try again.",
    onFirstInvalid: (field) => {
      // Move focus so keyboard and screen-reader users are not left guessing
      // which field the message is about.
      document.getElementById(`service-${field}`)?.focus();
    },
    autofillErrorMessage: "We couldn't fill this in. Try again in a moment.",
  });

  const runAutofill = useCallback(
    () =>
      form.autofill({
        entity: "service",
        fields: SERVICE_AUTOFILL_FIELDS,
        seeds: {
          name: form.values.name || undefined,
          description: form.values.description || undefined,
        },
      }),
    [form.autofill, form.values.name, form.values.description],
  );

  return {
    form: form.values,
    set: form.set,
    reset: form.reset,
    submitting: form.submitting,
    error: form.error,
    // The full server description when the failure came from the API, so the
    // page can render title + guidance + the action link instead of a bare
    // sentence. Null for local validation failures and non-API throws.
    errorDetail: form.errorDetail,
    // Errors only surface for a field the user touched — or one the AI filled,
    // so an invalid suggestion is visible instead of silently submitted.
    fieldErrors: form.fieldErrors,
    handleSubmit: form.handleSubmit,
    autofill: runAutofill,
    autofilling: form.autofilling,
    autofillError: form.autofillError,
    autofillNotes: form.autofillNotes,
    filledFields: useMemo(() => [...form.aiFilled], [form.aiFilled]),
    canUndoAutofill: form.canUndoAutofill,
    undoAutofill: form.undoAutofill,
  };
}
