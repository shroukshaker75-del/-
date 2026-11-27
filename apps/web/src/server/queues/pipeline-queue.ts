import { Queue } from "bullmq";
import { redisConnectionOptions } from "@/server/queues/redis-queue";

// ─── Video-pipeline queue (producer side, Feature 16) ────────────────────────
// Mirrors the "video-pipeline" Worker in apps/worker. The pipeline runs as one
// async job per project (hook variants → scene plans → Veo renders); enqueue
// failure is surfaced as 503 like media-video — no orphan PENDING projects.

export const VIDEO_PIPELINE_QUEUE_NAME = "video-pipeline";

export interface VideoPipelineJobData {
  projectId: string;
  organizationId: string;
}

let queue: Queue | null = null;

function getVideoPipelineQueue(): Queue | null {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl || redisUrl.trim().length === 0) return null;

  if (!queue) {
    queue = new Queue<VideoPipelineJobData>(VIDEO_PIPELINE_QUEUE_NAME, {
      connection: redisConnectionOptions(),
    });
  }
  return queue;
}

/** Enqueues one pipeline job. Returns false when Redis is unavailable. */
export async function enqueueVideoPipeline(data: VideoPipelineJobData): Promise<boolean> {
  const q = getVideoPipelineQueue();
  if (!q) return false;

  try {
    await q.add(VIDEO_PIPELINE_QUEUE_NAME, data, {
      removeOnComplete: 50,
      removeOnFail: 200,
    });
    return true;
  } catch (error) {
    console.warn(
      "[queue] failed to enqueue video-pipeline job:",
      error instanceof Error ? error.message : error,
    );
    return false;
  }
}