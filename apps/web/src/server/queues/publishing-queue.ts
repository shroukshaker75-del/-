import { Queue } from "bullmq";
import { redisConnectionOptions } from "@/server/queues/redis-queue";

// ─── Publishing queue (producer side, Feature 20) ─────────────────────────────
// Mirrors apps/web/src/lib/repurpose-queue.ts. Enqueue failure is surfaced
// as 503 — no orphan reviews that never run.

export const PUBLISHING_QUEUE_NAME = "publishing";

export interface PublishReviewJobData {
  contentAssetId: string;
  organizationId: string;
}

let reviewQueue: Queue | null = null;

function getReviewQueue(): Queue | null {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl || redisUrl.trim().length === 0) return null;
  if (!reviewQueue) {
    reviewQueue = new Queue<PublishReviewJobData>(PUBLISHING_QUEUE_NAME, {
      connection: redisConnectionOptions(),
    });
  }
  return reviewQueue;
}

export interface PublishJobData {
  publishTargetId: string;
  organizationId: string;
}

/** Enqueue a direct publish job for an already-queued target (publish-now). */
export async function enqueuePublish(data: PublishJobData): Promise<boolean> {
  const q = reviewQueue ?? getReviewQueue();
  if (!q) return false;
  const jobId = `publish-${data.publishTargetId}`;
  try {
    // A retained completed/failed job under the same stable id would make this
    // add a BullMQ no-op — the retry would silently never run. Free the id
    // first; if a job is genuinely in flight, treat it as already queued.
    const existing = await q.getJob(jobId).catch(() => null);
    if (existing) {
      const state = await existing.getState().catch(() => null);
      if (state !== "completed" && state !== "failed") return true;
      const removed = await existing
        .remove()
        .then(() => true)
        .catch(() => false);
      if (!removed) {
        const stillTerminal = await existing
          .getState()
          .catch(() => null);
        if (stillTerminal === "completed" || stillTerminal === "failed") return false;
        return true;
      }
    }
    await q.add("publish", data, {
      // Phase 4.1 replay safety: same target → same job, no double-publish.
      jobId,
      attempts: 3,
      backoff: { type: "exponential", delay: 10_000 },
      removeOnComplete: 50,
      removeOnFail: 200,
    });
    return true;
  } catch (error) {
    console.warn(
      "[queue] failed to enqueue publish job:",
      error instanceof Error ? error.message : error,
    );
    return false;
  }
}

/** Enqueue an async AI-review job. Returns false when Redis is unavailable. */
export async function enqueueReview(data: PublishReviewJobData): Promise<boolean> {
  const q = getReviewQueue();
  if (!q) return false;
  try {
    await q.add("review", data, {
      attempts: 2,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: 50,
      removeOnFail: 200,
    });
    return true;
  } catch (error) {
    console.warn(
      "[queue] failed to enqueue review job:",
      error instanceof Error ? error.message : error,
    );
    return false;
  }
}

// ─── Feature 25: Analytics-poll helper ────────────────────────────────────────
// Lives on its own queue (apps/worker/src/analytics/analytics-poll.ts) so the
// feature can be debugged independently of publishing.

export interface AnalyticsPollJobData {
  publishTargetId?: string;
  organizationId?: string;
}

export const ANALYTICS_QUEUE_NAME = "analytics-poll";

let analyticsPollQueue: Queue | null = null;

function getAnalyticsPollQueue(): Queue | null {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl || redisUrl.trim().length === 0) return null;
  if (!analyticsPollQueue) {
    analyticsPollQueue = new Queue<AnalyticsPollJobData>(ANALYTICS_QUEUE_NAME, {
      connection: redisConnectionOptions(),
    });
  }
  return analyticsPollQueue;
}

/** Enqueue an analytics-poll job (single target or full sweep). */
export async function enqueueAnalyticsPoll(data: AnalyticsPollJobData = {}): Promise<boolean> {
  const q = getAnalyticsPollQueue();
  if (!q) return false;
  try {
    await q.add("poll", data, {
      attempts: 1,
      removeOnComplete: 50,
      removeOnFail: 200,
    });
    return true;
  } catch (error) {
    console.warn(
      "[queue] failed to enqueue analytics-poll job:",
      error instanceof Error ? error.message : error,
    );
    return false;
  }
}