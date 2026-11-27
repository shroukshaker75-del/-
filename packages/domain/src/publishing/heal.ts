import { z } from "zod";

// ─── Self-heal + slot control contract ────────────────────────────────────────
// No schema changes: pause uses QUEUED (the scheduler only claims SCHEDULED),
// resume/retry return slots to SCHEDULED, reschedule rewrites scheduledFor,
// remove deletes the row. Heal attempts are counted with a "(heal n)" suffix
// inside the error string so the policy caps itself without new columns.

export const TargetControlSchema = z.object({
  /** pause: SCHEDULED→QUEUED · resume: QUEUED→SCHEDULED · retry: FAILED→SCHEDULED */
  action: z.enum(["pause", "resume", "retry", "reschedule", "remove"]),
  /** Required for reschedule. ISO datetime. */
  scheduledFor: z.string().min(1).max(64).optional(),
});

export type TargetControl = z.infer<typeof TargetControlSchema>;

export const HealReportSchema = z.object({
  scanned: z.number().int().min(0),
  healed: z.number().int().min(0),
  awaitingYou: z.number().int().min(0),
  skipped: z.number().int().min(0),
  items: z.array(
    z.object({
      targetId: z.string(),
      from: z.string(),
      to: z.string(),
      note: z.string(),
    }),
  ),
});

export type HealReport = z.infer<typeof HealReportSchema>;

/** Max automatic heal attempts per FAILED slot before it waits for a human. */
export const HEAL_MAX_ATTEMPTS = 3;

export function healAttempts(error: string | null): number {
  if (!error) return 0;
  const m = error.match(/\(heal (\d+)\)/);
  return m ? Number(m[1]) : 0;
}

export function withHealAttempt(error: string | null): string {
  const n = healAttempts(error) + 1;
  const base = (error ?? "").replace(/\s*\(heal \d+\)\s*/g, "").trim();
  return `${base} (heal ${n})`.trim();
}

/** Error code = text before the first ": " in the stored error string. */
export function errorCodeOf(error: string | null): string {
  if (!error) return "UNKNOWN";
  const i = error.indexOf(": ");
  return i > 0 ? error.slice(0, i) : error.slice(0, 40);
}

export type HealDecision =
  | { kind: "retry"; inMs: number }
  | { kind: "credential-check" }
  | { kind: "human" };

/**
 * Pure policy both executors (web trigger + worker pass) share. Attempt
 * counting lives in the error string — see withHealAttempt.
 */
export function decideHeal(error: string | null): HealDecision {
  const code = errorCodeOf(error);
  // Cap every code, including credential refreshes, before choosing a path:
  // otherwise a valid token with missing publish scopes would loop forever.
  if (healAttempts(error) >= HEAL_MAX_ATTEMPTS) return { kind: "human" };
  if (code === "CREDENTIALS_MISSING") return { kind: "credential-check" };
  if (
    code === "VALIDATION_ERROR" ||
    code === "REEL_NOT_READY" ||
    code === "NOT_FOUND" ||
    code === "MEDIA_UNAVAILABLE" ||
    // Bulk-cancelled slots (e.g. after a broken channel was cleaned up) must
    // stay dead. Without this they fall through to `retry` and the healer
    // revives them every few minutes, starving the account's publish rate
    // limit and blocking the slot the user actually wants to send.
    code === "QUARANTINED"
  ) {
    return { kind: "human" };
  }
  if (code === "RATE_LIMITED") return { kind: "retry", inMs: 3_600_000 };
  return { kind: "retry", inMs: 5 * 60_000 };
}

/**
 * Plain-language explanation + what happens next, shown on the calendar and
 * in the heal report. No jargon, always an action.
 */
export function explainPublishError(error: string | null): { title: string; next: string } {
  const code = errorCodeOf(error);
  switch (code) {
    case "CREDENTIALS_MISSING":
      return {
        title: "This channel's login expired or was never connected.",
        next: "Auto-heal tries to refresh it; if that fails, reconnect the account, then press Retry.",
      };
    case "RATE_LIMITED":
      return {
        title: "The platform said “slow down” — too many posts too fast.",
        next: "Auto-heal moves it to a later quiet slot automatically.",
      };
    case "TIMEOUT":
    case "ADAPTER_ERROR":
      return {
        title: "A temporary hiccup while talking to the platform.",
        next: "Auto-heal retries it on its own (up to 3 times).",
      };
    case "PROVIDER_REJECTED":
      return {
        title: "The platform refused this post (often auth or format).",
        next: "Auto-heal retries a few times, then asks you to check the account.",
      };
    case "MEDIA_UNAVAILABLE":
      return {
        title: "The video/image file could not be found.",
        next: "Check the creative in the library; re-attach it, then press Retry.",
      };
    case "VALIDATION_ERROR":
    case "REEL_NOT_READY":
      return {
        title: "Something about this post needs a human decision.",
        next: "Fix the underlying item, then press Retry.",
      };
    default:
      return {
        title: "This post failed and needs a look.",
        next: "Press Retry, or let auto-heal take a pass.",
      };
  }
}
