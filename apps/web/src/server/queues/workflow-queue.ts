import { Queue } from "bullmq";
import { redisConnectionOptions } from "@/server/queues/redis-queue";

// ─── Workflow queue (producer side) ──────────────────────────────────────────
// Separate from the legacy automation queue: one job per workflow run plus a
// one-minute scheduler tick that (a) creates runs for due ACTIVE workflows
// and (b) re-enqueues stranded QUEUED runs. A down Redis only delays runs —
// they stay QUEUED in the database, never lost.

export const WORKFLOW_QUEUE_NAME = "workflow";

export interface WorkflowJobData {
  /** run = execute one WorkflowRun step-by-step; tick = due-scan. */
  kind: "run" | "tick";
  runId?: string;
  organizationId?: string;
  /** BullMQ delayed retry bookkeeping. */
  attemptStep?: string;
  delayMs?: number;
}

let workflowQueue: Queue | null = null;

function getWorkflowQueue(): Queue | null {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl || redisUrl.trim().length === 0) return null;
  if (!workflowQueue) {
    workflowQueue = new Queue<WorkflowJobData>(WORKFLOW_QUEUE_NAME, {
      connection: redisConnectionOptions(),
    });
  }
  return workflowQueue;
}

/** Enqueue execution of one run. Returns false when Redis is unavailable. */
export async function enqueueWorkflowRun(runId: string, organizationId: string): Promise<boolean> {
  const q = getWorkflowQueue();
  if (!q) return false;
  try {
    await q.add(
      "run",
      { kind: "run", runId, organizationId },
      {
        jobId: `wfrun-${runId}`,
        attempts: 3,
        backoff: { type: "exponential", delay: 10_000 },
        removeOnComplete: 100,
        removeOnFail: 500,
      },
    );
    return true;
  } catch (error) {
    console.warn("[workflow-queue] enqueue failed:", error instanceof Error ? error.message : error);
    return false;
  }
}
