import { z } from "zod";

// ─── Phase 4.1: hardened dispatch contract ────────────────────────────────────
// Single source of truth for Direct Dispatch validation, per-platform rate
// limits, idempotency keys and retry classification. The API route
// (ai-shorts/[id]/dispatch) validates with DispatchBodySchema; the worker
// enforces PLATFORM_POST_LIMITS and isNonRetryablePublishError. No Prisma
// here — pure vocabulary + math, unit-tested in dispatch.test.ts.

export const DISPATCH_PLATFORMS = ["TikTok", "Instagram", "YouTube", "Facebook"] as const;
export type DispatchPlatform = (typeof DISPATCH_PLATFORMS)[number];

export const DispatchBodySchema = z.object({
  platforms: z.array(z.enum(DISPATCH_PLATFORMS)).max(10).optional(),
  /** Optional: narrow to specific social account ids. Omitted → all ACTIVE accounts on requested platforms. */
  accountIds: z.array(z.string().min(1).max(64)).max(10).optional(),
  caption: z.string().max(2200).optional(),
  hashtags: z.array(z.string().min(1).max(60)).max(30).optional(),
  /** ISO datetime. Omitted/invalid → now (route decides). */
  scheduledFor: z.string().min(1).max(64).optional(),
  /** Client replay key. Omitted → route derives a deterministic one. */
  idempotencyKey: z.string().min(8).max(128).optional(),
});

export type DispatchBody = z.infer<typeof DispatchBodySchema>;

/** Posts per rolling hour, per platform (conservative provider-safe defaults). */
export const PLATFORM_POST_LIMITS: Record<string, { perHour: number }> = {
  TIKTOK: { perHour: 10 },
  INSTAGRAM: { perHour: 25 },
  YOUTUBE: { perHour: 10 },
};

export function getPostLimit(platform: string): number {
  return PLATFORM_POST_LIMITS[platform]?.perHour ?? 5;
}

/**
 * Sliding-window check over already-recorded publish timestamps (epoch ms).
 * Pure math so the worker's Redis bucket and unit tests share semantics.
 */
export function isWithinLimit(
  publishedAtMs: readonly number[],
  nowMs: number,
  limit: number,
  windowMs: number = 3_600_000,
): boolean {
  let count = 0;
  for (const t of publishedAtMs) {
    if (t > nowMs - windowMs && t <= nowMs) count += 1;
  }
  return count < limit;
}

/** Milliseconds until the oldest timestamp in the window expires. */
export function msUntilWindowFrees(
  publishedAtMs: readonly number[],
  nowMs: number,
  windowMs: number = 3_600_000,
): number {
  let oldest: number | null = null;
  for (const t of publishedAtMs) {
    if (t > nowMs - windowMs && t <= nowMs && (oldest === null || t < oldest)) {
      oldest = t;
    }
  }
  return oldest === null ? 0 : oldest + windowMs - nowMs;
}

/** FNV-1a hex — dependency-free deterministic hashing for idempotency keys. */
export function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Deterministic dispatch key: same intent → same key → safe replay. */
export function buildDispatchKey(parts: {
  organizationId: string;
  reelId: string;
  platforms: readonly string[];
  scheduledFor: string;
  caption: string;
  accountIds?: readonly string[];
}): string {
  const canon = [
    parts.organizationId,
    parts.reelId,
    [...parts.platforms].sort().join(","),
    [...(parts.accountIds ?? [])].sort().join(","),
    parts.scheduledFor,
    parts.caption.slice(0, 200),
  ].join("|");
  return `dispatch:${fnv1aHex(canon)}`;
}

/**
 * Error codes that must NOT be retried by BullMQ (poison-message guard).
 * Everything else (RATE_LIMITED, TIMEOUT, ADAPTER_ERROR, PROVIDER_REJECTED…)
 * is transient and may be retried with backoff.
 */
const NON_RETRYABLE = new Set([
  "NOT_FOUND",
  "CREDENTIALS_MISSING",
  "VALIDATION_ERROR",
  "REEL_NOT_READY",
]);

export function isNonRetryablePublishError(code: string): boolean {
  return NON_RETRYABLE.has(code);
}

/** Max publish jobs the scheduler may leave queued before it backs off. */
export const PUBLISHING_MAX_QUEUED = 500;
/** Max due targets claimed per scheduler tick (fan-out pacing). */
export const SCHEDULER_TICK_LIMIT = 25;

// ─── Phase 4.2: publishing observability contract ─────────────────────────────

export const PublishingMetricsSchema = z.object({
  organizationId: z.string(),
  generatedAt: z.string().datetime(),
  targetsByStatus: z.record(z.string(), z.number().int().min(0)),
  dueNow: z.number().int().min(0),
  failedLast24h: z.number().int().min(0),
  publishedLast24hByPlatform: z.record(z.string(), z.number().int().min(0)),
  queue: z
    .object({
      waiting: z.number().int().min(0),
      active: z.number().int().min(0),
      delayed: z.number().int().min(0),
    })
    .nullable(),
});

export type PublishingMetrics = z.infer<typeof PublishingMetricsSchema>;
