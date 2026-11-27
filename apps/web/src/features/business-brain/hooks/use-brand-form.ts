"use client";

import { useCallback, useMemo } from "react";
import { useMarketingForm, type MarketingFormState } from "@/features/business-brain/hooks/use-marketing-form";

export interface BrandFormState extends MarketingFormState {
  brandName: string;
  logoUrl: string;
  colors: string;
  fonts: string;
  tone: string;
  voice: string;
  positioning: string;
  tagline: string;
  visualStyle: string;
  forbiddenTerms: string;
  preferredTerminology: string;
}

export const emptyBrandForm: BrandFormState = {
  brandName: "",
  logoUrl: "",
  colors: "",
  fonts: "",
  tone: "",
  voice: "",
  positioning: "",
  tagline: "",
  visualStyle: "",
  forbiddenTerms: "",
  preferredTerminology: "",
};

// colors/fonts are JSON records key:value; parse "key:value, key2:value2"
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

function toArray(value: string): string[] | undefined {
  const arr = value.split(",").map((s) => s.trim()).filter(Boolean);
  return arr.length > 0 ? arr : undefined;
}

export function toBrandPayload(form: BrandFormState) {
  return {
    brandName: form.brandName,
    logoUrl: form.logoUrl,
    colors: toRecord(form.colors),
    fonts: toRecord(form.fonts),
    tone: form.tone,
    voice: form.voice,
    positioning: form.positioning,
    tagline: form.tagline,
    visualStyle: form.visualStyle,
    forbiddenTerms: toArray(form.forbiddenTerms),
    preferredTerminology: toArray(form.preferredTerminology),
  };
}

function fromRecordValue(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const record = value as Record<string, unknown>;
  return Object.entries(record)
    .map(([k, v]) => `${k}:${String(v ?? "")}`)
    .join(", ");
}

function fromArrayValue(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value.join(", ");
}

export function brandFormFromData(data: Record<string, unknown>): BrandFormState {
  return {
    brandName: String(data.brandName ?? ""),
    logoUrl: String(data.logoUrl ?? ""),
    colors: fromRecordValue(data.colors),
    fonts: fromRecordValue(data.fonts),
    tone: String(data.tone ?? ""),
    voice: String(data.voice ?? ""),
    positioning: String(data.positioning ?? ""),
    tagline: String(data.tagline ?? ""),
    visualStyle: String(data.visualStyle ?? ""),
    forbiddenTerms: fromArrayValue(data.forbiddenTerms),
    preferredTerminology: fromArrayValue(data.preferredTerminology),
  };
}

export const BRAND_AUTOFILL_FIELDS = [
  "brandName",
  "colors",
  "fonts",
  "tone",
  "voice",
  "positioning",
  "tagline",
  "visualStyle",
  "forbiddenTerms",
  "preferredTerminology",
  // logoUrl is deliberately absent: a hallucinated logo link points at someone
  // else's file. The prompt builder excludes it too, so this is belt and braces.
] as const satisfies readonly (keyof BrandFormState & string)[];

export function useBrandForm(
  onSubmit: (body: ReturnType<typeof toBrandPayload>) => Promise<void>,
) {
  const save = useCallback(
    (values: BrandFormState) => onSubmit(toBrandPayload(values)),
    [onSubmit],
  );

  const form = useMarketingForm<BrandFormState>({
    initialValues: emptyBrandForm,
    onSubmit: save,
    // This page is both create and edit, so clearing it after a save would throw
    // away what the user just saved and drop them back to a blank form.
    resetOnSuccess: false,
    autofillErrorMessage: "We couldn't fill this in. Try again in a moment.",
  });

  const runAutofill = useCallback(
    () =>
      form.autofill({
        entity: "brand",
        fields: BRAND_AUTOFILL_FIELDS,
        seeds: {
          name: form.values.brandName || undefined,
          description: form.values.positioning || undefined,
        },
      }),
    [form.autofill, form.values.brandName, form.values.positioning],
  );

  return {
    form: form.values,
    set: form.set,
    setForm: form.setValues,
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
