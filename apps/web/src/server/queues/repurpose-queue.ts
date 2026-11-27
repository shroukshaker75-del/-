import { Queue } from "bullmq";
import { redisConnectionOptions } from "@/server/queues/redis-queue";

// ─── Repurpose queue (producer side, Feature 18) ─────────────────────────────
// Mirrors the "repurpose" Worker in apps/worker. One async job per project
// (summary → clip pack → channel pack); enqueue failure is surfaced as 503 —
// no orphan RUNNING projects.

export const REPURPOSE_QUEUE_NAME = "repurpose";

export interface RepurposeJobData {
  repurposeId: string;
  organizationId: string;
  clipCount?: number;
}

let queue: Queue | null = null;

function getRepurposeQueue(): Queue | null {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl || redisUrl.trim().length === 0) return null;

  if (!queue) {
    queue = new Queue<RepurposeJobData>(REPURPOSE_QUEUE_NAME, {
      connection: redisConnectionOptions(),
    });
  }
  return queue;
}

/** Enqueues one repurpose job. Returns false when Redis is unavailable. */
export async function enqueueRepurpose(data: RepurposeJobData): Promise<boolean> {
  const q = getRepurposeQueue();
  if (!q) return false;

  try {
    await q.add(REPURPOSE_QUEUE_NAME, data, {
      removeOnComplete: 50,
      removeOnFail: 200,
    });
    return true;
  } catch (error) {
    console.warn(
      "[queue] failed to enqueue repurpose job:",
      error instanceof Error ? error.message : error,
    );
    return false;
  }
}