import { prisma } from "@ai-marketing-os/db";
import { validateServerEnvironment } from "@ai-marketing-os/domain/server";
import { createServer } from "node:http";
import { Worker } from "bullmq";
import type IORedis from "ioredis";
import { loadRepoEnv } from "./env";
import { createRedisConnection } from "./redis";
import { createMediaVideoWorker, MEDIA_VIDEO_QUEUE_NAME } from "../media/media-worker";
import { createResearchWorker, RESEARCH_QUEUE_NAME } from "../intelligence/research-worker";
import { createWebsiteScanWorker, WEBSITE_SCAN_QUEUE_NAME } from "../intelligence/scanner-worker";
import {
  createVideoPipelineWorker,
  VIDEO_PIPELINE_QUEUE_NAME,
} from "../media/video-pipeline-worker";
import {
  createSourceVideoWorker,
  SOURCE_VIDEO_QUEUE_NAME,
} from "../media/source-video-worker";
import {
  createRepurposeWorker,
  REPURPOSE_QUEUE_NAME,
} from "../media/repurpose-worker";
import {
  createPublishingWorker,
  ensureSchedulerJob,
  PUBLISHING_QUEUE_NAME,
} from "../publishing-worker";
import {
  createAnalyticsPollWorker,
  ensureAnalyticsPollJob,
  ANALYTICS_QUEUE_NAME,
} from "../analytics/analytics-poll";
import {
  createTrendsWorker,
  ensureTrendScanJob,
  TRENDS_QUEUE_NAME,
} from "../intelligence/trends/trend-scan";
import {
  createCompetitorIntelWorker,
  ensureIntelScanJob,
  COMPETITOR_INTEL_QUEUE_NAME,
} from "../intelligence/competitors/intel-scan";
import {
  createAnalystWorker,
  ensureAnalystJobs,
  ANALYST_QUEUE_NAME,
} from "../analytics/analyst-worker";
import { registerBuiltinAdapters } from "../publishing/platforms/registry";
import {
  createPlanJobsWorker,
  ensurePlanJobs,
  PLAN_QUEUE_NAME,
} from "../analytics/plan-jobs";
import { createAutomationWorker, AUTOMATION_QUEUE_NAME } from "../automations/automation-worker";
import { ensureAutomationSchedulers } from "../schedulers/automation";
import { createWorkflowWorker, ensureWorkflowScheduler } from "../automations/workflow-worker";
import { createAutopilotWorker, ensureAutopilotScheduler } from "../schedulers/autopilot";

// Load repo-root .env before anything reads env keys (GEMINI_API_KEY etc.).
loadRepoEnv();

/**
 * Health listener.
 *
 * Workers consume queues and never serve traffic, but hosting platforms still
 * probe a container port (Hostless defaults to 8080). Listening keeps the
 * process "healthy" without touching the consumers. Disabled when no port is
 * configured, so local runs stay unchanged.
 *
 * WEB_BASE_URL takes precedence over PORT in `webBase()` (autopilot-scheduler),
 * so binding PORT here cannot change the URL the worker calls back on.
 */
let ready = false;
let registrationErrors = 0;
function startHealthServer(): void {
  const raw = (process.env.PORT ?? process.env.WORKER_HEALTH_PORT ?? "").trim();
  const port = Number(raw);
  if (!raw || !Number.isInteger(port) || port <= 0) return;
  try {
    createServer((_req, res) => {
      res.writeHead(ready ? 200 : 503, { "content-type": "text/plain" });
      res.end(ready ? "ready" : "starting");
    })
      .listen(port, "0.0.0.0", () => console.log(`[health] listening on :${port}`))
      .on("error", (error) =>
        console.error(`[health] cannot listen on :${port}:`, errorMessage(error)),
      );
  } catch (error) {
    console.error("[health] failed to start:", errorMessage(error));
  }
}

interface OnboardingCompletedJobData {
  organizationId: string;
  businessName: string;
  completedAt: string;
}

async function main() {
  validateServerEnvironment();
  startHealthServer();
  const connection = createRedisConnection();

  const worker = new Worker<OnboardingCompletedJobData>(
    "onboarding-completed",
    async (job) => {
      console.log(`[worker] processing job ${job.id} (${job.name})`);
      console.log("[worker] job data:", job.data);
      // Stub: real logic (e.g., kick off AI brand analysis) goes here later.
    },
    { connection },
  );

  worker.on("completed", (job) => {
    console.log(`[worker] job ${job.id} completed`);
  });

  worker.on("failed", (job, err) => {
    console.error(`[worker] job ${job?.id} failed:`, err.message);
  });

  worker.on("error", (err) => {
    console.error("[worker] error:", err.message);
  });

  console.log("[worker] listening for 'onboarding-completed' jobs…");

  // Website-scan queue: scrapes + audits sites for existing business brains.
  const scanWorker = createWebsiteScanWorker(connection);
  scanWorker.on("completed", (job) => {
    console.log(`[scanner] job ${job.id} completed`);
  });
  scanWorker.on("failed", (job, err) => {
    console.error(`[scanner] job ${job?.id} failed:`, err.message);
  });
  scanWorker.on("error", (err) => {
    console.error("[scanner] error:", err.message);
  });
  console.log(`[worker] listening for '${WEBSITE_SCAN_QUEUE_NAME}' jobs…`);

  // Market-research queue: runs research reports for existing business brains.
  const researchWorker = createResearchWorker(connection);
  researchWorker.on("completed", (job) => {
    console.log(`[research] job ${job.id} completed`);
  });
  researchWorker.on("failed", (job, err) => {
    console.error(`[research] job ${job?.id} failed:`, err.message);
  });
  researchWorker.on("error", (err) => {
    console.error("[research] error:", err.message);
  });
  console.log(`[worker] listening for '${RESEARCH_QUEUE_NAME}' jobs…`);

  // Media-video queue: runs Veo long-running video generation for MediaAssets.
  const mediaVideoWorker = createMediaVideoWorker(connection);
  mediaVideoWorker.on("completed", (job) => {
    console.log(`[media] job ${job.id} completed`);
  });
  mediaVideoWorker.on("failed", (job, err) => {
    console.error(`[media] job ${job?.id} failed:`, err.message);
  });
  mediaVideoWorker.on("error", (err) => {
    console.error("[media] error:", err.message);
  });
  console.log(`[worker] listening for '${MEDIA_VIDEO_QUEUE_NAME}' jobs…`);

  // Video-pipeline queue (Feature 16): orchestrates hook variants → scene
  // plans → Veo renders for one VideoProject.
  const videoPipelineWorker = createVideoPipelineWorker(connection);
  videoPipelineWorker.on("completed", (job) => {
    console.log(`[pipeline] job ${job.id} completed`);
  });
  videoPipelineWorker.on("failed", (job, err) => {
    console.error(`[pipeline] job ${job?.id} failed:`, err.message);
  });
  videoPipelineWorker.on("error", (err) => {
    console.error("[pipeline] error:", err.message);
  });
  console.log(`[worker] listening for '${VIDEO_PIPELINE_QUEUE_NAME}' jobs…`);

  // Source-video queue (Feature 17): transcribes + cuts an existing video
  // (upload | YouTube) into vertical reels with ffmpeg.
  const sourceVideoWorker = createSourceVideoWorker(connection);
  sourceVideoWorker.on("completed", (job) => {
    console.log(`[source-video] job ${job.id} completed`);
  });
  sourceVideoWorker.on("failed", (job, err) => {
    console.error(`[source-video] job ${job?.id} failed:`, err.message);
  });
  sourceVideoWorker.on("error", (err) => {
    console.error("[source-video] error:", err.message);
  });
  console.log(`[worker] listening for '${SOURCE_VIDEO_QUEUE_NAME}' jobs…`);

  // Repurpose queue (Feature 18): turns a COMPLETED SourceVideo into the full
  // content system — summary, up to 10 clips with metadata, and the channel
  // pack (Instagram/LinkedIn/X/blog/newsletter assets) with no strategy gate.
  const repurposeWorker = createRepurposeWorker(connection);
  repurposeWorker.on("completed", (job) => {
    console.log(`[repurpose] job ${job.id} completed`);
  });
  repurposeWorker.on("failed", (job, err) => {
    console.error(`[repurpose] job ${job?.id} failed:`, err.message);
  });
  repurposeWorker.on("error", (err) => {
    console.error("[repurpose] error:", err.message);
  });
  console.log(`[worker] listening for '${REPURPOSE_QUEUE_NAME}' jobs…`);

  // Publishing queue (Feature 20/21): AI review gate, adapter-driven publish,
  // and a repeatable scheduler scanning for due SCHEDULED targets every minute.
  // Adapters must be wired before any publishing/analytics job runs.
  registerBuiltinAdapters();
  const publishingWorker = createPublishingWorker(connection);
  publishingWorker.on("completed", (job) => {
    console.log(`[publishing] job ${job.id} completed`);
  });
  publishingWorker.on("failed", (job, err) => {
    console.error(`[publishing] job ${job?.id} failed:`, err.message);
  });
  publishingWorker.on("error", (err) => {
    console.error("[publishing] error:", err.message);
  });
  console.log(`[worker] listening for '${PUBLISHING_QUEUE_NAME}' jobs…`);
  await ensureSchedulerJob(connection).catch((err) => {
    registrationErrors += 1;
    console.error("[publishing] scheduler registration failed:", errorMessage(err));
  });

  // Analytics-poll queue (Feature 25): hourly + manual post-metrics refresh.
  // Separate queue so the feature can be debugged independently of publishing.
  const analyticsWorker = createAnalyticsPollWorker(connection);
  analyticsWorker.on("completed", (job) => {
    console.log(`[analytics] job ${job.id} completed`);
  });
  analyticsWorker.on("failed", (job, err) => {
    console.error(`[analytics] job ${job?.id} failed:`, err.message);
  });
  analyticsWorker.on("error", (err) => {
    console.error("[analytics] error:", err.message);
  });
  console.log(`[worker] listening for '${ANALYTICS_QUEUE_NAME}' jobs…`);
  await ensureAnalyticsPollJob(connection).catch((err) => {
    console.error("[analytics] poll registration failed:", errorMessage(err));
  });
  // Remove the pre-folder-split schedulers that were registered on the
  // publishing queue (features now own their own queues).
  await removeLegacySchedulers(connection).catch(() => {});

  // Trends queue (Feature 29): 12-hourly trend scan + AI summarization.
  // Separate queue so the feature can be debugged independently of publishing.
  const trendsWorker = createTrendsWorker(connection);
  trendsWorker.on("completed", (job) => {
    console.log(`[trends] job ${job.id} completed`);
  });
  trendsWorker.on("failed", (job, err) => {
    console.error(`[trends] job ${job?.id} failed:`, err.message);
  });
  trendsWorker.on("error", (err) => {
    console.error("[trends] error:", err.message);
  });
  console.log(`[worker] listening for '${TRENDS_QUEUE_NAME}' jobs…`);
  await ensureTrendScanJob(connection).catch((err) => {
    console.error("[trends] scan registration failed:", errorMessage(err));
  });

  // Competitor-intel queue (Feature 30): daily website scrape + LLM analysis
  // for each competitor. Separate queue so the feature can be debugged
  // independently.
  const competitorIntelWorker = createCompetitorIntelWorker(connection);
  competitorIntelWorker.on("completed", (job) => {
    console.log(`[competitor-intel] job ${job.id} completed`);
  });
  competitorIntelWorker.on("failed", (job, err) => {
    console.error(`[competitor-intel] job ${job?.id} failed:`, err.message);
  });
  competitorIntelWorker.on("error", (err) => {
    console.error("[competitor-intel] error:", err.message);
  });
  console.log(`[worker] listening for '${COMPETITOR_INTEL_QUEUE_NAME}' jobs…`);
  await ensureIntelScanJob(connection).catch((err) => {
    console.error("[competitor-intel] registration failed:", errorMessage(err));
  });


  // Analyst queue (Daily AI Analyst + weekly executive reports): walks each
  // org's live data daily, writes persistent Alert flags, and persists a
  // WEEKLY MarketReport so /reports has history without manual runs.
  const analystWorker = createAnalystWorker(connection);
  analystWorker.on("completed", (job) => {
    console.log(`[analyst] job ${job.id} completed`);
  });
  analystWorker.on("failed", (job, err) => {
    console.error(`[analyst] job ${job?.id} failed:`, err.message);
  });
  analystWorker.on("error", (err) => {
    console.error("[analyst] error:", err.message);
  });
  console.log(`[worker] listening for '${ANALYST_QUEUE_NAME}' jobs…`);
  await ensureAnalystJobs(connection).catch((err) => {
    registrationErrors += 1;
    console.error("[analyst] scheduler registration failed:", errorMessage(err));
  });


  // Plan-maintenance queue: nightly funnel rollup → assumption check →
  // weekly calibration. Feeds the Marketing Plan page's pre-computed reads.
  const planJobsWorker = createPlanJobsWorker(connection);
  planJobsWorker.on("completed", (job) => {
    console.log(`[plan] job ${job.id} completed`);
  });
  planJobsWorker.on("failed", (job, err) => {
    console.error(`[plan] job ${job?.id} failed:`, err.message);
  });
  planJobsWorker.on("error", (err) => {
    console.error("[plan] error:", err.message);
  });
  console.log(`[worker] listening for '${PLAN_QUEUE_NAME}' jobs…`);
  await ensurePlanJobs(connection).catch((err) => {
    registrationErrors += 1;
    console.error("[plan] scheduler registration failed:", errorMessage(err));
  });

  // Automation queue: evaluates trigger/scheduled/workflow rules asynchronously.
  // Decouples automation execution from web request paths.
  const automationWorker = createAutomationWorker(connection);
  automationWorker.on("completed", (job) => {
    console.log(`[automation] job ${job.id} completed`);
  });
  automationWorker.on("failed", (job, err) => {
    console.error(`[automation] job ${job?.id} failed:`, err.message);
  });
  automationWorker.on("error", (err) => {
    console.error("[automation] error:", err.message);
  });
  console.log(`[worker] listening for '${AUTOMATION_QUEUE_NAME}' jobs…`);
  await ensureAutomationSchedulers(connection).catch((err) => {
    registrationErrors += 1;
    console.error("[automation] scheduler registration failed:", err.message);
  });
  // Autopilot queue: every-minute tick for recurring video/post schedules.
  // Survives tab close - generation + dispatch run here, not the browser.
  const autopilotWorker = createAutopilotWorker(connection);
  autopilotWorker.on("completed", (job) => {
    console.log("[autopilot] job " + job.id + " completed");
  });
  autopilotWorker.on("failed", (job, err) => {
    console.error("[autopilot] job failed:", err.message);
  });
  autopilotWorker.on("error", (err) => {
    console.error("[autopilot] error:", err.message);
  });
  console.log("[worker] listening for autopilot jobs...");
  await ensureAutopilotScheduler(connection).catch((err) => {
    registrationErrors += 1;
    console.error("[autopilot] scheduler registration failed:", err.message);
  });


  // Unified workflow queue: due-schedule ticks + step-by-step run execution.
  const workflowWorker = createWorkflowWorker(connection);
  workflowWorker.on("completed", (job) => {
    console.log("[workflow] job " + job.id + " completed");
  });
  workflowWorker.on("failed", (job, err) => {
    console.error("[workflow] job failed:", err.message);
  });
  workflowWorker.on("error", (err) => {
    console.error("[workflow] error:", err.message);
  });
  console.log("[worker] listening for workflow jobs...");
  await ensureWorkflowScheduler(connection).catch((err) => {
    registrationErrors += 1;
    console.error("[workflow] scheduler registration failed:", err.message);
  });

  if (registrationErrors) throw new Error("Scheduler registration failed; worker is not ready");
  await prisma.$queryRaw`SELECT 1`;
  await Promise.race([
    Promise.all([worker, scanWorker, researchWorker, mediaVideoWorker, videoPipelineWorker, sourceVideoWorker, repurposeWorker, publishingWorker, analyticsWorker, trendsWorker, competitorIntelWorker, analystWorker, planJobsWorker, automationWorker, autopilotWorker, workflowWorker].map(consumer => consumer.waitUntilReady())),
    new Promise<never>((_, reject) => { const timer = setTimeout(() => reject(new Error("Queue readiness timeout")), 30_000); timer.unref(); }),
  ]);
  ready = true;
  const shutdown = async () => {
    ready = false;
    console.log("[worker] shutting down…");
    await workflowWorker.close();
    await autopilotWorker.close();
    await mediaVideoWorker.close();
    await videoPipelineWorker.close();
    await sourceVideoWorker.close();
    await repurposeWorker.close();
    await publishingWorker.close();
    await analyticsWorker.close();
    await trendsWorker.close();
    await competitorIntelWorker.close();
    await analystWorker.close();
    await planJobsWorker.close();
    await automationWorker.close();
    await researchWorker.close();
    await scanWorker.close();
    await worker.close();
    await connection.quit();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[worker] fatal error:", err);
  process.exit(1);
});

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ─── Remove legacy schedulers registered on the publishing queue from the
// pre-folder-split worker (analytics-poll + trend-scan lived in that queue) ─────

async function removeLegacySchedulers(connection: IORedis): Promise<void> {
  const { Queue } = await import("bullmq");
  const queue = new Queue("publishing", { connection });
  for (const key of ["analytics-poll-hourly", "trend-scan-bi-daily"]) {
    try {
      await queue.removeJobScheduler(key);
      console.log(`[worker] removed legacy scheduler ${key} from publishing queue`);
    } catch {
      // Already gone — fine.
    }
  }
  await queue.close().catch(() => {});
}
