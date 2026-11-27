import { Queue } from "bullmq";
import type IORedis from "ioredis";
import { prisma } from "@ai-marketing-os/db";

// ─── Scheduler job keys ────────────────────────────────────────────────────────
const SCHEDULER_JOBS = [
  // Daily automations (runs at 06:00 UTC)
  {
    key: "automation-daily",
    name: "daily-automation",
    pattern: "0 6 * * *", // 06:00 UTC daily
    trigger: "DAILY_SCHEDULED",
  },
  // Hourly automations (runs at minute 0)
  {
    key: "automation-hourly",
    name: "hourly-automation",
    pattern: "0 * * * *", // Every hour at minute 0
    trigger: "HOURLY_SCHEDULED",
  },
  // Weekly automations (runs Monday 06:00 UTC)
  {
    key: "automation-weekly",
    name: "weekly-automation",
    pattern: "0 6 * * 1", // Monday 06:00 UTC
    trigger: "WEEKLY_SCHEDULED",
  },
  // Monthly automations (runs 1st of month 06:00 UTC)
  {
    key: "automation-monthly",
    name: "monthly-automation",
    pattern: "0 6 1 * *", // 1st of month 06:00 UTC
    trigger: "MONTHLY_SCHEDULED",
  },
] as const;

export async function ensureAutomationSchedulers(connection: IORedis): Promise<void> {
  const queue = new Queue("automation", { connection });

  for (const job of SCHEDULER_JOBS) {
    try {
      await queue.upsertJobScheduler(job.key, {
        pattern: job.pattern,
      }, {
        name: job.name,
        data: { type: "scheduled", trigger: job.trigger },
      });
      console.log(`[automation] registered scheduler ${job.key} (${job.pattern})`);
    } catch (error) {
      console.error(`[automation] failed to register scheduler ${job.key}:`, error);
    }
  }

  await queue.close().catch(() => {});
}

export async function removeAutomationSchedulers(connection: IORedis): Promise<void> {
  const queue = new Queue("automation", { connection });

  for (const job of SCHEDULER_JOBS) {
    try {
      await queue.removeJobScheduler(job.key);
      console.log(`[automation] removed scheduler ${job.key}`);
    } catch {
      // Already gone
    }
  }

  await queue.close().catch(() => {});
}

// ─── Scheduled trigger processor ───────────────────────────────────────────────
// Called by the automation worker when a scheduled job fires.
// Finds all orgs with enabled rules for the trigger and enqueues them.

export async function processScheduledTrigger(
  connection: IORedis,
  trigger: string,
): Promise<void> {
  const orgs = await prisma.organization.findMany({
    where: {
      automationRules: {
        some: { trigger, enabled: true },
      },
    },
    select: { id: true },
    take: 100, // Process in batches
  });

  for (const org of orgs) {
    const brain = await prisma.businessBrain.findUnique({
      where: { organizationId: org.id },
      select: { id: true },
    });
    if (!brain) continue;

    // Enqueue a scheduled job for this org
    const queue = new Queue("automation", { connection });
    await queue.add("scheduled", {
      type: "scheduled",
      trigger,
      organizationId: org.id,
      businessBrainId: brain.id,
      context: { scheduledAt: new Date().toISOString() },
    }, {
      jobId: `sched-${trigger}-${org.id}-${new Date().toISOString().slice(0, 13)}`,
      attempts: 2,
      backoff: { type: "exponential", delay: 10_000 },
      removeOnComplete: 50,
      removeOnFail: 200,
    });
    await queue.close().catch(() => {});
  }
}