import { Queue } from "bullmq";
import { redisConnectionOptions } from "@/server/queues/redis-queue";

// ─── Source-video queue (producer side, Feature 17) ──────────────────────────
// Mirrors the "source-video" Worker in apps/worker. One job walks an existing
// video (upload | YouTube) through transcribe → key moments → ffmpeg cuts.
// Enqueue failure is surfaced as 503; the row is deleted again so no orphan
// PENDING sources exist when Redis is down.

export const SOURCE_VIDEO_QUEUE_NAME = "source-video";

export interface SourceVideoJobData {
  sourceVideoId: string;
  organizationId: string;
}

let queue: Queue | null = null;

function getSourceVideoQueue(): Queue | null {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl || redisUrl.trim().length === 0) return null;

  if (!queue) {
    queue = new Queue<SourceVideoJobData>(SOURCE_VIDEO_QUEUE_NAME, {
      connection: redisConnectionOptions(),
    });
  }
  return queue;
}

/** Enqueues one source-video job. Returns false when Redis is unavailable. */
export async function enqueueSourceVideo(data: SourceVideoJobData): Promise<boolean> {
  const q = getSourceVideoQueue();
  if (!q) return false;

  try {
    await q.add(SOURCE_VIDEO_QUEUE_NAME, data, {
      removeOnComplete: 50,
      removeOnFail: 200,
    });
    return true;
  } catch (error) {
    console.warn(
      "[queue] failed to enqueue source-video job:",
      error instanceof Error ? error.message : error,
    );
    return false;
  }
}