"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import type { AutofillEntity, AutofillSeed } from "@ai-marketing-os/domain";
import { api, errorDescriptionOf } from "@/shared/http/api";
import type { ErrorDescription } from "@/shared/errors/guidance";
import {
  mergeAutofillValues,
  type AutofillResult,
  type MarketingFormState,
} from "@/features/business-brain/contracts/autofill";

/**
 * Shared form behaviour for the Business Brain forms, plus the AI autofill bar
 * that sits above them.
 *
 * Two rules shape this hook, and both exist to keep the AI honest:
 *
 * 1. Autofill never overwrites something the user typed. The user's own words
 *    are the only facts they actually have, so an AI guess may only fill a
 *    field that is still blank. A user who corrects a suggestion can also
 *    never be "corrected back" by a second run.
 * 2. Autofill never persists. It returns values into form state; the form's
 *    own Save button is the only thing that writes. Everything downstream
 *    (personas, content, strategy) is derived from the Business Brain, so an
 *    unreviewed guess must never reach it.
 *
 * Because AI-written values are ordinary form state after they land, the user
 * reviews and edits them exactly like anything else they typed — there is no
 * separate "accept" step that could be skipped or misread.
 *
 * The merge rules live in `@/lib/autofill` so they are testable without React.
 */

export type { AutofillResult, MarketingFormState } from "@/features/business-brain/contracts/autofill";

/** Field-keyed validation messages, e.g. `{ price: "Enter a number" }`. */
export type FieldErrorMap<T extends MarketingFormState> = Partial<
  Record<keyof T & string, string>
>;

export interface UseMarketingFormOptions<T extends MarketingFormState> {
  initialValues: T;
  /** Performs the real, validated save. Throws to surface a form-level error. */
  onSubmit: (values: T) => Promise<void>;
  /** Reset after a successful save. Defaults to `initialValues`. */
  resetTo?: T;
  /**
   * Clear the form after a successful save. Defaults to `true`; set `false` for
   * a form that is also the edit form (brand), where resetting would throw away
   * what the user just saved.
   */
  resetOnSuccess?: boolean;
  /** Shown when autofill fails with no API guidance of its own. */
  autofillErrorMessage?: string;
  /**
   * Client-side validation, run before submit and after every edit. When
   * supplied, an invalid form blocks the save and the messages are returned as
   * `fieldErrors`.
   */
  validate?: (values: T) => FieldErrorMap<T>;
  /** Message shown when validation blocks the submit. */
  validationMessage?: string;
  /**
   * Called with the first invalid field so the page can move focus to it. Not
   * called for a form with no `validate`.
   */
  onFirstInvalid?: (field: keyof T & string) => void;
}

export function useMarketingForm<T extends MarketingFormState>({
  initialValues,
  onSubmit,
  resetTo,
  resetOnSuccess = true,
  autofillErrorMessage,
  validate,
  validationMessage,
  onFirstInvalid,
}: UseMarketingFormOptions<T>) {
  const [values, setValues] = useState<T>(initialValues);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * The full server description when a failure came from the API, so callers can
   * render the title, guidance and action link instead of a bare sentence.
   */
  const [errorDetail, setErrorDetail] = useState<ErrorDescription | null>(null);

  // ── Validation ─────────────────────────────────────────────────────────────
  const [fieldErrors, setFieldErrors] = useState<FieldErrorMap<T>>({});
  const [touched, setTouched] = useState<Partial<Record<keyof T & string, boolean>>>({});

  // ── Autofill ───────────────────────────────────────────────────────────────
  const [autofilling, setAutofilling] = useState(false);
  const [autofillError, setAutofillError] = useState<ErrorDescription | null>(null);
  const [autofillNotes, setAutofillNotes] = useState<string | null>(null);
  /** Fields currently holding an AI suggestion, for the "AI filled this" marker. */
  const [aiFilled, setAiFilled] = useState<ReadonlySet<string>>(new Set());
  /**
   * Values as they were before the last successful autofill, plus whether that
   * snapshot is still offered, so Undo restores the form exactly.
   */
  const [undoAvailable, setUndoAvailable] = useState(false);
  const beforeAutofill = useRef<T | null>(null);
  /**
   * Mirror of the latest values so the merge in `autofill` sees anything the
   * user typed while the request was in flight, without making the callback
   * depend on `values` and re-create itself on every keystroke.
   */
  const valuesRef = useRef<T>(values);
  valuesRef.current = values;

  const set = useCallback(
    (key: keyof T) =>
      (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const next = event.target.value;
        setValues((current) => ({ ...current, [key]: next }));
        setTouched((t) => ({ ...t, [key]: true }));
        if (error) setError(null);
        // Re-validate the field the moment it is edited: a stale error under a
        // field the user just fixed is worse than no validation at all.
        if (validate) {
          const key2 = key as keyof T & string;
          setFieldErrors((prev) => {
            if (prev[key2] === undefined) return prev;
            const all = validate({ ...valuesRef.current, [key]: next });
            const merged = { ...prev };
            if (all[key2] === undefined) delete merged[key2];
            else merged[key2] = all[key2];
            return merged;
          });
        }
        // Once the user touches an AI-suggested field it becomes theirs: drop
        // the marker so the UI stops implying they should check it again, and
        // keep it out of the undo set.
        setAiFilled((current) => {
          if (!current.has(key as string)) return current;
          const next2 = new Set(current);
          next2.delete(key as string);
          return next2;
        });
      },
    [error, validate],
  );

  /**
   * Errors to display.
   *
   * A field complains once the user has touched it — **or** once the AI filled
   * it. That second condition is the important one: the user never typed in an
   * autofilled field, so a `touched`-only rule would hide the one message that
   * matters. If the model returns `price: "abc"`, the form would otherwise let
   * an invalid value through to a save button the user trusts.
   */
  const visibleFieldErrors = useMemo(() => {
    if (!validate) return {} as FieldErrorMap<T>;
    const out: FieldErrorMap<T> = {};
    for (const [key, message] of Object.entries(fieldErrors)) {
      const field = key as keyof T & string;
      if (touched[field] || aiFilled.has(field)) out[field] = message;
    }
    return out;
  }, [fieldErrors, touched, aiFilled, validate]);

  /**
   * Ask the AI to fill the blank fields of this form.
   *
   * `fields` is passed by the caller (the form knows its own shape) rather than
   * inferred, so the model is never asked for a key the form cannot render.
   */
  const autofill = useCallback(
    async (input: {
      entity: AutofillEntity;
      fields: readonly (keyof T & string)[];
      seeds: AutofillSeed;
    }) => {
      setAutofilling(true);
      setAutofillError(null);
      setAutofillNotes(null);

      try {
        const result = await api<AutofillResult>("/business-brain/autofill", {
          method: "POST",
          body: {
            entity: input.entity,
            seeds: input.seeds,
            fields: input.fields,
          },
        });

        // Merged against a snapshot rather than inside a state updater: the
        // updater form would run twice under StrictMode, firing the marker
        // update twice and making "did anything land?" ambiguous.
        const current = valuesRef.current;
        const merge = mergeAutofillValues(current, result.values, input.fields);

        setAutofillNotes(result.notes ?? null);

        if (merge.filledFields.length === 0) return;

        // Only snapshot when something actually changed, so Undo is never
        // offered for a run that did nothing.
        beforeAutofill.current = current;
        setUndoAvailable(true);
        setValues(merge.values as T);
        // Validate the merged result immediately. An AI value is not exempt
        // from the form's own rules, and the user is about to be asked to save.
        if (validate) setFieldErrors(validate(merge.values as T));
        setAiFilled((prev) => {
          const merged = new Set(prev);
          for (const field of merge.filledFields) merged.add(field);
          return merged;
        });
      } catch (err) {
        setAutofillError(
          errorDescriptionOf(err) ?? {
            code: "AUTOFILL_FAILED",
            title: "Could not fill the form",
            message: autofillErrorMessage ?? "Something went wrong. Please try again.",
            severity: "error",
          },
        );
      } finally {
        setAutofilling(false);
      }
    },
    [autofillErrorMessage, validate],
  );

  /** Restore the form to exactly how it looked before the last autofill. */
  const undoAutofill = useCallback(() => {
    const snapshot = beforeAutofill.current;
    if (!snapshot) return;
    setValues(snapshot);
    beforeAutofill.current = null;
    setUndoAvailable(false);
    setAiFilled(new Set());
    setAutofillNotes(null);
    if (validate) setFieldErrors(validate(snapshot));
  }, [validate]);

  const reset = useCallback(() => {
    setValues(resetTo ?? initialValues);
    setError(null);
    setErrorDetail(null);
    setFieldErrors({});
    setTouched({});
    // Autofill state goes too: the bar's "We filled in …" line and its Undo
    // button describe the *previous* values, so leaving them behind would make
    // an emptied form claim the AI filled it and offer to restore a snapshot
    // the user can no longer see.
    setAiFilled(new Set());
    setAutofillNotes(null);
    beforeAutofill.current = null;
    setUndoAvailable(false);
  }, [initialValues, resetTo]);

  const handleSubmit = useCallback(
    /**
     * The event is optional so the same function can drive a form's `onSubmit`
     * and a "Try again" button on a failed request.
     */
    async (event?: React.FormEvent) => {
      event?.preventDefault();
      if (submitting) return;
      setError(null);
      setErrorDetail(null);

      if (validate) {
        const errors = validate(values);
        setFieldErrors(errors);
        const invalidFields = Object.keys(errors) as (keyof T & string)[];
        if (invalidFields.length > 0) {
          setError(validationMessage ?? "Fix the highlighted fields and try again.");
          setErrorDetail(null);
          // A blocked submit is an explicit request to see what is wrong, so
          // every offending field becomes visible. Revealing only the focused
          // one would leave messages hidden under inputs that still look valid.
          setTouched((t) => {
            const next = { ...t };
            for (const field of invalidFields) next[field] = true;
            return next;
          });
          // Move focus to the first problem so keyboard and screen-reader users
          // are not left guessing which field the message is about.
          onFirstInvalid?.(invalidFields[0]);
          return;
        }
      }

      setSubmitting(true);
      try {
        await onSubmit(values);
        // Suggestions are not part of the saved record, so a fresh form starts
        // clean rather than pre-loaded with the previous entity's guesses.
        if (resetOnSuccess) {
          setValues(resetTo ?? initialValues);
          setAiFilled(new Set());
          setAutofillNotes(null);
          beforeAutofill.current = null;
          setUndoAvailable(false);
        }
        setFieldErrors({});
        setTouched({});
      } catch (err) {
        setErrorDetail(errorDescriptionOf(err));
        setError(err instanceof Error ? err.message : "Could not save. Please try again.");
      } finally {
        setSubmitting(false);
      }
    },
    [
      initialValues,
      onFirstInvalid,
      onSubmit,
      resetOnSuccess,
      resetTo,
      submitting,
      validate,
      validationMessage,
      values,
    ],
  );

  return {
    values,
    set,
    /** Bulk replace, for a form that is also the edit form (brand). */
    setValues,
    submitting,
    error,
    errorDetail,
    fieldErrors: visibleFieldErrors,
    handleSubmit,
    reset,
    // Autofill
    autofill,
    autofilling,
    autofillError,
    autofillNotes,
    aiFilled,
    canUndoAutofill: undoAvailable,
    undoAutofill,
  };
}

export type UseMarketingFormReturn<T extends MarketingFormState> = ReturnType<
  typeof useMarketingForm<T>
>;
