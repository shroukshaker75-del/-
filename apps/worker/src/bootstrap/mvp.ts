import { validateServerEnvironment } from "@ai-marketing-os/domain/server";
/**
 * MVP worker entrypoint.
 *
 * Boots only the three queues the MVP needs — publishing, automation, and
 * workflow — plus the onboarding-completed consumer the web app still
 * enqueues to. `index.ts` keeps the full worker set for the other Railway
 * service; nothing is deleted.
 *
 * Critical: `ensureSchedulerJob` is what scans for due SCHEDULED publish
 * targets every minute. The schedule API only flips the row's status, so
 * without this registration nothing ever publishes.
 */

import { Worker } from "bullmq";
import { loadRepoEnv } from "./env";
import { createRedisConnection } from "./redis";
import { registerBuiltinAdapters } from "../publishing/platforms/registry";
import {
  createPublishingWorker,
  ensureSchedulerJob,
  PUBLISHING_QUEUE_NAME,
} from "../publishing-worker";
import {
  createAutomationWorker,
  AUTOMATION_QUEUE_NAME,
} from "../automations/automation-worker";
import { ensureAutomationSchedulers } from "../schedulers/automation";
import {
  createWorkflowWorker,
  ensureWorkflowScheduler,
  WORKFLOW_QUEUE_NAME,
} from "../automations/workflow-worker";

// Load repo-root .env before anything reads provider keys.
loadRepoEnv();

interface OnboardingCompletedJobData {
  organizationId: string;
  businessName: string;
  completedAt: string;
}

async function main() {
  validateServerEnvironment();
  const connection = createRedisConnection();

  // The web app still enqueues here after signup. Consume it so jobs do not
  // accumulate silently; the handler stays a stub until brand analysis ships.
  const onboardingWorker = new Worker<OnboardingCompletedJobData>(
    "onboarding-completed",
    async (job) => {
      console.log(`[mvp-worker] onboarding job ${job.id} (${job.name})`);
      console.log("[mvp-worker] onboarding data:", job.data);
    },
    { connection },
  );
  onboardingWorker.on("completed", (job) => {
    console.log(`[mvp-worker] onboarding job ${job.id} completed`);
  });
  onboardingWorker.on("failed", (job, err) => {
    console.error(`[mvp-worker] onboarding job ${job?.id} failed:`, err.message);
  });
  onboardingWorker.on("error", (err) => {
    console.error("[mvp-worker] onboarding error:", err.message);
  });

  // Adapters must be registered before any publishing job runs.
  registerBuiltinAdapters();

  const publishingWorker = createPublishingWorker(connection);
  publishingWorker.on("completed", (job) => {
    console.log(`[mvp-worker] publishing job ${job.id} completed`);
  });
  publishingWorker.on("failed", (job, err) => {
    console.error(`[mvp-worker] publishing job ${job?.id} failed:`, err.message);
  });
  publishingWorker.on("error", (err) => {
    console.error("[mvp-worker] publishing error:", err.message);
  });
  console.log(`[mvp-worker] listening for '${PUBLISHING_QUEUE_NAME}' jobs`);
  await ensureSchedulerJob(connection).catch((err) => {
    console.error("[mvp-worker] publishing scheduler registration failed:", errorMessage(err));
  });

  const automationWorker = createAutomationWorker(connection);
  automationWorker.on("completed", (job) => {
    console.log(`[mvp-worker] automation job ${job.id} completed`);
  });
  automationWorker.on("failed", (job, err) => {
    console.error(`[mvp-worker] automation job ${job?.id} failed:`, err.message);
  });
  automationWorker.on("error", (err) => {
    console.error("[mvp-worker] automation error:", err.message);
  });
  console.log(`[mvp-worker] listening for '${AUTOMATION_QUEUE_NAME}' jobs`);
  await ensureAutomationSchedulers(connection).catch((err) => {
    console.error("[mvp-worker] automation scheduler registration failed:", errorMessage(err));
  });

  const workflowWorker = createWorkflowWorker(connection);
  workflowWorker.on("completed", (job) => {
    console.log(`[mvp-worker] workflow job ${job.id} completed`);
  });
  workflowWorker.on("failed", (job, err) => {
    console.error(`[mvp-worker] workflow job ${job?.id} failed:`, err.message);
  });
  workflowWorker.on("error", (err) => {
    console.error("[mvp-worker] workflow error:", err.message);
  });
  console.log(`[mvp-worker] listening for '${WORKFLOW_QUEUE_NAME}' jobs`);
  await ensureWorkflowScheduler(connection).catch((err) => {
    console.error("[mvp-worker] workflow scheduler registration failed:", errorMessage(err));
  });

  console.log(
    "[mvp-worker] ready — publishing, automation, workflow, onboarding (3 queues + schedulers)",
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[mvp-worker] ${signal} received — shutting down`);

    try {
      await Promise.all([
        onboardingWorker.close(),
        publishingWorker.close(),
        automationWorker.close(),
        workflowWorker.close(),
      ]);
      await connection.quit();
    } catch (err) {
      console.error("[mvp-worker] shutdown error:", errorMessage(err));
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("[mvp-worker] fatal error:", err);
  process.exit(1);
});

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
