import { Queue } from "bullmq";
import { redisConnectionOptions } from "@/server/queues/redis-queue";

// ─── Media-video queue (producer side, Features 14 + 15) ─────────────────────
// Mirrors the "media-video" Worker in apps/worker. Unlike the research queue,
// enqueue failure is surfaced to the caller: video generation cannot run
// synchronously, so a Redis-less environment returns 503 and no row persists.

export const MEDIA_VIDEO_QUEUE_NAME = "media-video";

export interface MediaVideoJobData {
  assetId: string;
  organizationId: string;
  businessBrainId: string;
  prompt: string;
  type: string;
  format: string;
  durationSeconds: number;
  aspectRatio: string;
}

let queue: Queue | null = null;

function getMediaVideoQueue(): Queue | null {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl || redisUrl.trim().length === 0) return null;

  if (!queue) {
    queue = new Queue<MediaVideoJobData>(MEDIA_VIDEO_QUEUE_NAME, {
      connection: redisConnectionOptions(),
    });
  }
  return queue;
}

/** Enqueues one video job. Returns false when Redis is unavailable. */
export async function enqueueMediaVideo(data: MediaVideoJobData): Promise<boolean> {
  const q = getMediaVideoQueue();
  if (!q) return false;

  try {
    await q.add(MEDIA_VIDEO_QUEUE_NAME, data, {
      removeOnComplete: 100,
      removeOnFail: 500,
    });
    return true;
  } catch (error) {
    console.warn(
      "[queue] failed to enqueue media-video job:",
      error instanceof Error ? error.message : error,
    );
    return false;
  }
}
