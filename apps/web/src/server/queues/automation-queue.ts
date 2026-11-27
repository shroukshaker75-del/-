import { Queue } from "bullmq";
import { redisConnectionOptions } from "@/server/queues/redis-queue";

// ─── Automation queue (producer side) ─────────────────────────────────────────
// Enqueues automation jobs for async processing by the worker.
// Supports: scheduled runs, event-driven triggers, multi-step workflows.

export const AUTOMATION_QUEUE_NAME = "automation";

export interface AutomationJobData {
  /** Type of automation job */
  type: "trigger" | "scheduled" | "workflow" | "eval";
  /** Trigger name (e.g., LEAD_CREATED, DAILY_REPORT) */
  trigger: string;
  /** Organization context */
  organizationId: string;
  businessBrainId: string;
  /** Optional: specific rule ID to run (for manual/run-now) */
  ruleId?: string;
  /** Optional: workflow definition for multi-step */
  workflow?: AutomationWorkflow;
  /** Context data for the trigger */
  context: Record<string, unknown>;
  /** Idempotency key to prevent duplicate processing */
  idempotencyKey?: string;
}

export interface AutomationWorkflow {
  /** Workflow name */
  name: string;
  /** Steps to execute in order */
  steps: AutomationWorkflowStep[];
  /** Whether to stop on step failure */
  stopOnFailure: boolean;
  /** Rollback steps on failure (compensating transactions) */
  rollbackSteps?: AutomationWorkflowStep[];
}

export interface AutomationWorkflowStep {
  /** Unique step identifier */
  id: string;
  /** Action to perform */
  action: string;
  /** Action configuration */
  config: Record<string, unknown>;
  /** Condition to evaluate before running (JS expression with context access) */
  condition?: string;
  /** Retry configuration */
  retry?: { attempts: number; backoffMs: number };
  /** Timeout in ms */
  timeoutMs?: number;
}

let automationQueue: Queue | null = null;

function getAutomationQueue(): Queue | null {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl || redisUrl.trim().length === 0) return null;

  if (!automationQueue) {
    automationQueue = new Queue<AutomationJobData>(AUTOMATION_QUEUE_NAME, {
      connection: redisConnectionOptions(),
    });
  }
  return automationQueue;
}

/** Enqueue an automation job. Returns false when Redis is unavailable. */
export async function enqueueAutomation(data: AutomationJobData): Promise<boolean> {
  const q = getAutomationQueue();
  if (!q) return false;

  try {
    const jobId = data.idempotencyKey ?? `auto-${data.trigger}-${data.organizationId}-${Date.now()}`;
    await q.add(data.type, data, {
      jobId,
      attempts: 3,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: 100,
      removeOnFail: 500,
    });
    return true;
  } catch (error) {
    console.warn(
      "[queue] failed to enqueue automation job:",
      error instanceof Error ? error.message : error,
    );
    return false;
  }
}

/** Enqueue a trigger-based automation (called from API routes or other workers) */
export async function enqueueTrigger(
  trigger: string,
  context: Record<string, unknown>,
  options?: { organizationId: string; businessBrainId: string; ruleId?: string },
): Promise<boolean> {
  return enqueueAutomation({
    type: "trigger",
    trigger,
    context,
    organizationId: options?.organizationId ?? context.organizationId as string,
    businessBrainId: options?.businessBrainId ?? context.businessBrainId as string,
    ruleId: options?.ruleId,
  });
}

/** Enqueue a scheduled automation (called by scheduler) */
export async function enqueueScheduled(
  trigger: string,
  context: Record<string, unknown>,
  options: { organizationId: string; businessBrainId: string },
): Promise<boolean> {
  return enqueueAutomation({
    type: "scheduled",
    trigger,
    context,
    organizationId: options.organizationId,
    businessBrainId: options.businessBrainId,
    idempotencyKey: `sched-${trigger}-${options.organizationId}-${new Date().toISOString().slice(0, 13)}`, // hourly dedup
  });
}

/** Enqueue a multi-step workflow */
export async function enqueueWorkflow(
  workflow: AutomationWorkflow,
  context: Record<string, unknown>,
  options: { organizationId: string; businessBrainId: string },
): Promise<boolean> {
  return enqueueAutomation({
    type: "workflow",
    trigger: "WORKFLOW",
    context,
    organizationId: options.organizationId,
    businessBrainId: options.businessBrainId,
    workflow,
    idempotencyKey: `wf-${workflow.name}-${options.organizationId}-${Date.now()}`,
  });
}