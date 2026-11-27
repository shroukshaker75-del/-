"use client";

import Link from "next/link";
import { Info, Loader2, RotateCcw, Sparkles, Wand2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { ErrorNotice } from "@/components/ErrorNotice";
import { cn } from "@/shared/utils";
import { listFieldNames } from "@/features/business-brain/contracts/autofill";
import { useAutofillContext } from "@/features/business-brain/hooks/use-autofill-context";
import type { ErrorDescription } from "@/shared/errors/guidance";

/**
 * The bar that sits above a Business Brain form and offers to fill it in.
 *
 * Copy rules, because this is the most-watched string in the product:
 * - It never says "Accept" or "Apply". There is nothing to accept: the values
 *   land in the form as editable text the user still has to save.
 * - It says "Fill in for me" because that is literally what happens, and
 *   "You can change anything before you save" is on screen while it runs so
 *   the trust question is answered before it is asked.
 * - After a run it says what was filled, not "Done!".
 * - Before a run it says what the AI *needs*, with a link to the page that
 *   supplies it. A button that fails with no stated reason is the thing this
 *   bar exists to avoid, so the bar states its own inputs instead of waiting
 *   for a failure to explain them.
 * - `startHint` names the exact field(s) to type first. The generic "an
 *   answer in your own words" is only the fallback: a user who filled some
 *   other field can't tell why the hint is still there.
 */

/**
 * Fallback for the form-first-step sentence when a page supplies none.
 *
 * Says what the bar does and points at the form, and stops there. The brain
 * half of the sentence is deliberately absent: only the component knows whether
 * the brain needs anything, and baking that claim into a default would be a
 * guess. `describeAutofillContext` supplies it, and it is appended separately.
 */
function defaultFormHint(): string {
  return `Type an answer in the form below and press Fill in for me.`;
}

export interface MagicAutofillBarProps {
  onAutofill: () => void;
  onUndo?: () => void;
  autofilling?: boolean;
  /** Field names the AI filled on the last run, for the confirmation line. */
  filledFields?: readonly string[];
  notes?: string | null;
  error?: ErrorDescription | null;
  onRetry?: () => void;
  /** Noun for the form, e.g. "audience" — used in the prompt button label. */
  entityLabel?: string;
  /**
   * Whether the form already holds an answer of the user's own. False shows
   * the "here's what the AI needs" line and the link that fixes it.
   */
  hasAnswer?: boolean;
  /** Where to add the business detail the AI reads. Omit to hide the link. */
  improveHref?: string;
  /**
   * Link text to `improveHref`. The default names the destination, not the
   * action: "Add business details" described an intention the user had no way
   * to complete, because nothing said which details. Naming the page tells
   * them where they are going before they commit to going there.
   */
  improveLabel?: string;
  /**
   * Concrete first step shown when the form has no answer yet, naming the
   * exact field(s) that unlock a good fill — e.g. "Type the competitor's
   * name below, then press Fill in for me." Without this the bar only says
   * "an answer in your own words", and a user who filled any OTHER field
   * reasonably concludes the bar is broken when the hint stays put.
   *
   * Mind the direction. The bar renders above the form fields, so the field a
   * hint points at is always *below* it. Every hint that said "above" was
   * sending users to the top of the page, which is where they already were.
   */
  startHint?: string;
  disabled?: boolean;
  className?: string;
}

export function MagicAutofillBar({
  onAutofill,
  onUndo,
  autofilling = false,
  filledFields = [],
  notes,
  error,
  onRetry,
  entityLabel = "form",
  hasAnswer = false,
  improveHref,
  improveLabel = "Open your Business Profile",
  startHint,
  disabled = false,
  className,
}: MagicAutofillBarProps) {
  const hasFilled = filledFields.length > 0;
  const needsInput = !hasFilled && !autofilling && !error;

  // The nudge is the fix for "the AI has nothing to work from". Once the user
  // has a complete Business Brain there is nothing to fix, so the nudge goes
  // away — that is the only way a user can ever get rid of it, and the whole
  // reason this used to feel permanent. `unknown` (loading, or the check
  // failed) keeps the nudge, because guessing "you're done" when we have not
  // checked would hide a real gap.
  const contextState = useAutofillContext();
  const context =
    contextState.status === "ready" ? contextState.context : null;
  const brainReady = context?.level === "ready";

  // The profile link is only an offer. With a ready brain there is nothing to
  // improve, so the button is dropped rather than shown as a dead end.
  const showImproveLink = improveHref !== undefined && !brainReady;
  // Same specificity rule as the error card: name the missing detail instead
  // of the generic destination label.
  const improveText =
    !brainReady && context?.missing?.[0]
      ? `Add ${context.missing[0].toLowerCase()}`
      : improveLabel;

  // The page supplies the form-specific first step ("type the competitor's
  // name below"); the component appends the brain sentence, because only it
  // knows whether the brain still needs anything. A page that hard-coded the
  // brain advice is what made this unfixable from one place — the copy would
  // keep telling a complete profile to complete itself.
  const brainLine = brainReady
    ? `Your Business Brain is filled in, so this starts from your real business.`
    : (context?.message ?? null);
  const formLine = startHint ?? defaultFormHint();

  const hint =
    brainLine && formLine
      ? formLine.endsWith(".")
        ? `${formLine} ${brainLine}`
        : `${formLine}. ${brainLine}`
      : (brainLine ?? formLine);

  // Error codes whose guidance blames a thin brain. The card's profile link
  // follows the same rule as the hint link: silent when the brain is ready
  // (a complete profile must never be told to complete itself), and naming
  // the exact missing detail otherwise ("Add business details" names an
  // intention the user cannot complete — nothing says which details).
  // Model-failure codes (AUTOFILL_MODEL_ERROR, PROVIDER_BUSY, …) are untouched:
  // their problem is the provider, and no profile edit fixes that.
  const BRAIN_BLAMING_CODES = new Set(["AUTOFILL_FAILED", "AUTOFILL_EMPTY"]);
  const displayError: ErrorDescription | null = (() => {
    if (!error || !BRAIN_BLAMING_CODES.has(error.code)) return error ?? null;
    if (brainReady) return { ...error, action: undefined };
    const firstMissing = context?.missing?.[0];
    if (firstMissing && error.action) {
      return {
        ...error,
        action: { ...error.action, label: `Add ${firstMissing.toLowerCase()}` },
      };
    }
    return error;
  })();

  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-primary/25 bg-primary/[0.06] p-4",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
            <Wand2 className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium">
              Answer one question, get the rest
            </p>
            <p className="text-xs text-muted-foreground">
              Tell us a little about your business and we&apos;ll fill the blank
              fields for this {entityLabel}. You can change anything before you
              save.
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {onUndo && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onUndo}
              disabled={autofilling}
            >
              <RotateCcw />
              Undo
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            onClick={onAutofill}
            disabled={autofilling || disabled}
          >
            {autofilling ? (
              <>
                <Loader2 className="animate-spin" />
                Filling in…
              </>
            ) : hasFilled ? (
              <>
                <Sparkles />
                Fill the rest
              </>
            ) : (
              <>
                <Sparkles />
                Fill in for me
              </>
            )}
          </Button>
        </div>
      </div>

      {needsInput && !hasAnswer && (
        <div className="flex flex-col gap-2">
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0 text-sky-400" />
            <span>{hint}</span>
          </p>
          {showImproveLink && (
            <Link
              href={improveHref as string}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              {improveText}
            </Link>
          )}
        </div>
      )}

      {hasFilled && (
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <Sparkles className="mt-0.5 size-3.5 shrink-0 text-primary" />
          <span>
            We filled in {listFieldNames(filledFields)}. These are suggestions —
            read them and fix anything that isn&apos;t true, then save.
            {notes ? ` ${notes}` : ""}
          </span>
        </p>
      )}

      {error && (
        <ErrorNotice error={displayError ?? error} onRetry={onRetry ?? onAutofill} />
      )}
    </div>
  );
}
