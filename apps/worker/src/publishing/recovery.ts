import { prisma } from "@ai-marketing-os/db";
import { canReplaceQueuedJob } from "./outcome";

// ─── Stuck PUBLISHING recovery + stable job-id hygiene ────────────────────────
// The scheduler claims a target (SCHEDULED → PUBLISHING) before adding a BullMQ
// job. If that job is lost (worker crash, Redis eviction, deploy mid-flight) the
// target has no terminal transition and sits in PUBLISHING forever. The heal
// pass reclaims those rows with a clear, non-retryable reason.
//
// The same pass also removes retained completed/failed jobs under the stable
// `publish-<targetId>` id. Without that, a UI Retry re-adds the SAME id and
// BullMQ treats it as a duplicate no-op — the silent retry failure this module
// exists to prevent.

export const PUBLISH_JOB_PREFIX = "publish-";
/** Default: a publish may legitimately run for uploads + provider polling. */
export const DEFAULT_STUCK_PUBLISHING_MS = 15 * 60_000;

export function publishJobId(publishTargetId: string): string {
  return `${PUBLISH_JOB_PREFIX}${publishTargetId}`;
}

export function stuckPublishingTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.PUBLISHING_STUCK_TIMEOUT_MS);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_STUCK_PUBLISHING_MS;
  // Never reclaim faster than one minute — avoids racing a healthy worker.
  return Math.max(60_000, Math.floor(raw));
}

export function isStuckPublishing(
  updatedAt: Date,
  now: Date = new Date(),
  timeoutMs: number = DEFAULT_STUCK_PUBLISHING_MS,
): boolean {
  const age = now.getTime() - updatedAt.getTime();
  return Number.isFinite(age) && age >= timeoutMs;
}

export interface StuckPublishTargetRow {
  id: string;
  organizationId: string;
  businessBrainId: string;
  contentAssetId: string;
  updatedAt: Date;
}

export interface RecoveryDb {
  publishTarget: {
    findMany(args: unknown): Promise<StuckPublishTargetRow[]>;
    updateMany(args: unknown): Promise<{ count: number }>;
  };
  activityLog: {
    create(args: unknown): Promise<unknown>;
  };
}

export interface PublishJobRemover {
  remove(jobId: string): Promise<unknown>;
}

export interface ReclaimResult {
  reclaimed: number;
  contentAssetIds: string[];
  targetIds: string[];
}

/**
 * Marks targets that have been PUBLISHING longer than the timeout as FAILED
 * with `PUBLISHING_TIMEOUT`, logs an activity entry, and frees their stable
 * job ids. Returns the content assets whose aggregate should be recomputed.
 */
export async function reclaimStuckPublishingTargets(options: {
  db?: RecoveryDb;
  queue?: PublishJobRemover | null;
  now?: Date;
  timeoutMs?: number;
  limit?: number;
} = {}): Promise<ReclaimResult> {
  const db = options.db ?? (prisma as unknown as RecoveryDb);
  const now = options.now ?? new Date();
  const timeoutMs = options.timeoutMs ?? stuckPublishingTimeoutMs();
  const cutoff = new Date(now.getTime() - timeoutMs);
  const limit = Math.max(1, Math.min(options.limit ?? 50, 200));

  const stuck = await db.publishTarget.findMany({
    where: { status: "PUBLISHING", updatedAt: { lt: cutoff } },
    orderBy: { updatedAt: "asc" },
    take: limit,
    select: {
      id: true,
      organizationId: true,
      businessBrainId: true,
      contentAssetId: true,
      updatedAt: true,
    },
  });

  const result: ReclaimResult = { reclaimed: 0, contentAssetIds: [], targetIds: [] };

  for (const target of stuck) {
    const minutes = Math.max(1, Math.round(timeoutMs / 60_000));
    const error =
      `PUBLISHING_TIMEOUT: No publish result since ${target.updatedAt.toISOString()} ` +
      `(stuck in PUBLISHING for over ${minutes} min). The slot was reclaimed — press Retry to publish again.`;

    // Optimistic guard: only reclaim if it is STILL publishing. A publish that
    // finished between our read and this write must win.
    const updated = await db.publishTarget.updateMany({
      where: {
        id: target.id,
        status: "PUBLISHING",
        updatedAt: { lt: cutoff },
      },
      data: { status: "FAILED", error },
    });
    if (updated.count === 0) continue;

    result.reclaimed += 1;
    result.targetIds.push(target.id);
    result.contentAssetIds.push(target.contentAssetId);

    await db.activityLog
      .create({
        data: {
          organizationId: target.organizationId,
          businessBrainId: target.businessBrainId,
          entityType: "publish_target",
          entityId: target.id,
          action: "UPDATED",
          detail: {
            healer: true,
            code: "PUBLISHING_TIMEOUT",
            note: `Reclaimed a slot stuck in PUBLISHING for over ${minutes} min.`,
          },
        },
      })
      .catch(() => {});

    if (options.queue) {
      // Free the stable id so Retry can enqueue a fresh runnable job.
      await options.queue.remove(publishJobId(target.id)).catch(() => {});
    }

    console.warn(
      JSON.stringify({
        svc: "publishing",
        outcome: "reclaimed_stuck",
        targetId: target.id,
        organizationId: target.organizationId,
        idleMs: now.getTime() - target.updatedAt.getTime(),
      }),
    );
  }

  return result;
}

/** Remove a retained terminal job so the UI's stable-id Retry can run. */
export async function releasePublishJobId(
  queue: PublishJobRemover | null | undefined,
  publishTargetId: string,
): Promise<void> {
  if (!queue) return;
  await queue.remove(publishJobId(publishTargetId)).catch(() => {});
}

export interface PublishQueueLike {
  getJob(
    jobId: string,
  ): Promise<
    | {
        getState(): Promise<string>;
        remove(): Promise<unknown>;
      }
    | null
    | undefined
  >;
  add(name: string, data: unknown, options?: Record<string, unknown>): Promise<unknown>;
}

/**
 * Adds a publish job under the stable `publish-<targetId>` id, first removing a
 * retained COMPLETED/FAILED job. Without the removal, a UI Retry (same id) is a
 * BullMQ no-op and the target silently never publishes.
 */
export async function enqueuePublishJob(
  queue: PublishQueueLike,
  data: { publishTargetId: string; organizationId: string },
): Promise<{ enqueued: boolean; reason?: string }> {
  const jobId = publishJobId(data.publishTargetId);
  const existing = await queue.getJob(jobId).catch(() => null);
  if (existing) {
    const state = await existing.getState().catch(() => null);
    if (!canReplaceQueuedJob(state)) {
      return { enqueued: false, reason: state ?? "unknown" };
    }
    await existing.remove().catch(() => {});
  }

  await queue.add("publish", data, {
    jobId,
    attempts: 3,
    backoff: { type: "exponential", delay: 10_000 },
    removeOnComplete: 50,
    removeOnFail: 200,
  });
  return { enqueued: true };
}
