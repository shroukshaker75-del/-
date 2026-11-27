// ─── Feature 20: Publishing Engine lifecycle catalog ───────────────────────────
// The per-asset pipeline (Draft → AI Review → Human Approval → Scheduled →
// Publishing → Published) and the per-slot target stages. Pure vocabulary —
// the worker and calendar pages both lean on these predicates.

export const APPROVAL_LIFECYCLE = [
  "DRAFT",
  "IN_REVIEW",
  "APPROVED",
  "SCHEDULED",
  "PUBLISHING",
  "PUBLISHED",
] as const;

/** `ApprovalStatus` values that are terminal (no further machine action). */
export const ASSET_TERMINAL_STATUSES = ["PUBLISHED", "SUPERSEDED"] as const;

/** Review verdicts an AI review can return (Feature 20 gate). */
export const REVIEW_VERDICTS = ["PASS", "REVISE"] as const;

/** Issue severities inside a review report. */
export const REVIEW_SEVERITIES = ["LOW", "MEDIUM", "HIGH"] as const;

/** Per-slot publishing stages (mirrors the DB PublishTargetStatus + the adapter lifecycle). */
export const PUBLISH_TARGET_STAGES = [
  "QUEUED",
  "SCHEDULED",
  "PUBLISHING",
  "PUBLISHED",
  "FAILED",
] as const;

/** `PublishTargetStatus` values that are terminal (no more machine action). */
export const PUBLISH_TARGET_TERMINAL_STATUSES = ["PUBLISHED", "FAILED"] as const;

export type ApprovalLifecycle = (typeof APPROVAL_LIFECYCLE)[number];
export type PublishTargetStage = (typeof PUBLISH_TARGET_STAGES)[number];

/** Can a human approve this asset? (Draft or pulled back from a failed review.) */
export function isApprovable(status: string): boolean {
  return status === "DRAFT" || status === "IN_REVIEW";
}

/** Is the asset far enough along to be scheduled? (human-approved) */
export function canSchedule(status: string): boolean {
  return status === "APPROVED" || isInPipeline(status);
}

/** All statuses that appear once scheduling started. */
export function isInPipeline(status: string): boolean {
  return ["SCHEDULED", "PUBLISHING", "PUBLISHED"].includes(status);
}

export function isAssetTerminal(status: string): boolean {
  return (ASSET_TERMINAL_STATUSES as readonly string[]).includes(status);
}

export function isPublishTargetTerminal(status: string): boolean {
  return (PUBLISH_TARGET_TERMINAL_STATUSES as readonly string[]).includes(status);
}

/**
 * Aggregate asset status from its targets (single source of truth after
 * scheduling). Rule: any PUBLISHING → PUBLISHING; else all PUBLISHED →
 * PUBLISHED; else any SCHEDULED/QUEUED → SCHEDULED; else leave APPROVED.
 */
export function aggregateAssetStatus(
  targets: ReadonlyArray<{ status: string }>,
  fallback: string = "APPROVED",
): string {
  if (targets.length === 0) return fallback;
  if (targets.some((t) => t.status === "PUBLISHING")) return "PUBLISHING";
  if (targets.every((t) => t.status === "PUBLISHED")) return "PUBLISHED";
  if (
    targets.some((t) => t.status === "SCHEDULED" || t.status === "QUEUED")
  ) {
    return "SCHEDULED";
  }
  return fallback;
}