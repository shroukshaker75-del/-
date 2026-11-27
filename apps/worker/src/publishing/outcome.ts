import type { PublishDelivery, PublishResult } from "./platforms/types";

// ─── Honest publish outcomes ──────────────────────────────────────────────────
// One pure decision point shared by the worker and its tests. An adapter saying
// "ok" is not enough: the provider may have created a draft or a private post.
// Only a result that explicitly claims public visibility (or a legacy adapter
// that makes no claim) may be stored as PUBLISHED.

export type PublishOutcome =
  | {
      kind: "published";
      externalPostId?: string;
      analytics?: Record<string, unknown>;
    }
  | {
      kind: "not_public";
      /** Provider id, still useful for a "open in provider" link. */
      externalPostId?: string;
      delivery: PublishDelivery;
      detail: string;
    }
  | {
      kind: "failed";
      code: string;
      message: string;
      retryable: boolean;
    };

export function classifyPublishResult(result: PublishResult): PublishOutcome {
  if (!result.ok) {
    return {
      kind: "failed",
      code: result.error.code,
      message: result.error.message,
      retryable: result.error.retryable,
    };
  }

  if (result.publiclyVisible === false) {
    const delivery = result.delivery ?? "DRAFT";
    return {
      kind: "not_public",
      externalPostId: result.externalPostId,
      delivery,
      detail:
        result.note ??
        (delivery === "DRAFT"
          ? "Uploaded as a draft — it is not public yet. Finish it in the provider app."
          : "The provider accepted this post but it is not publicly visible."),
    };
  }

  return {
    kind: "published",
    externalPostId: result.externalPostId,
    analytics: result.analytics,
  };
}

export type FailureAction = "retry" | "fail";

/**
 * BullMQ retry policy for one failed attempt. A retryable error with attempts
 * left leaves the target PUBLISHING (so the retried job is allowed to run);
 * only the final attempt writes FAILED. Non-retryable codes settle immediately.
 */
export function decideFailureAction(input: {
  attemptsMade: number;
  attempts: number;
  retryable: boolean;
  nonRetryableCode?: boolean;
}): FailureAction {
  const total = Math.max(1, input.attempts);
  const thisAttempt = input.attemptsMade + 1;
  if (input.nonRetryableCode) return "fail";
  if (input.retryable && thisAttempt < total) return "retry";
  return "fail";
}

/** A terminal job id must be freed so the UI's Retry (same stable jobId) runs. */
export function shouldReleaseJobId(input: {
  completed: boolean;
  attemptsMade: number;
  attempts: number;
}): boolean {
  if (input.completed) return true;
  return input.attemptsMade >= Math.max(1, input.attempts);
}

/** States that still represent work in flight — re-adding must not duplicate. */
export function canReplaceQueuedJob(state: string | null | undefined): boolean {
  return state === "completed" || state === "failed";
}
