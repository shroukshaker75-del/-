// ─── Worker automation triggers ───────────────────────────────────────────────
// Helper functions for workers to fire automation events.
// Usage: import { triggerAutomation } from "@/lib/worker-automation";
// await triggerAutomation("VIDEO_COMPLETED", { organizationId, businessBrainId, videoProjectId: "..." });

import { Queue } from "bullmq";
import { createRedisConnection } from "../bootstrap/redis";

const AUTOMATION_QUEUE_NAME = "automation";

export interface AutomationTriggerContext {
  organizationId: string;
  businessBrainId: string;
  [key: string]: unknown;
}

let triggerQueue: Queue | null = null;

function getTriggerQueue(): Queue | null {
  if (!triggerQueue) {
    triggerQueue = new Queue(AUTOMATION_QUEUE_NAME, {
      connection: createRedisConnection(),
    });
  }
  return triggerQueue;
}

/**
 * Fire an automation trigger from a worker.
 * Enqueues a job that the automation worker will process.
 */
export async function triggerAutomation(
  trigger: string,
  context: AutomationTriggerContext,
): Promise<boolean> {
  const q = getTriggerQueue();
  if (!q) return false;

  try {
    await q.add("trigger", {
      type: "trigger",
      trigger,
      organizationId: context.organizationId,
      businessBrainId: context.businessBrainId,
      context,
    }, {
      jobId: `trigger-${trigger}-${context.organizationId}-${Date.now()}`,
      attempts: 3,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: 100,
      removeOnFail: 500,
    });
    return true;
  } catch (error) {
    console.warn(`[worker-automation] failed to enqueue ${trigger}:`, error);
    return false;
  }
}

// ─── Convenience helpers for common worker events ─────────────────────────────

export async function onVideoCompleted(context: AutomationTriggerContext & {
  videoProjectId: string;
  videoVariantId?: string;
  videoUrl?: string;
}): Promise<boolean> {
  return triggerAutomation("VIDEO_COMPLETED", context);
}

export async function onVideoFailed(context: AutomationTriggerContext & {
  videoProjectId: string;
  error: string;
}): Promise<boolean> {
  return triggerAutomation("VIDEO_FAILED", context);
}

export async function onPublishCompleted(context: AutomationTriggerContext & {
  publishTargetId: string;
  platform: string;
  postUrl?: string;
}): Promise<boolean> {
  return triggerAutomation("PUBLISH_COMPLETED", context);
}

export async function onPublishFailed(context: AutomationTriggerContext & {
  publishTargetId: string;
  platform: string;
  error: string;
}): Promise<boolean> {
  return triggerAutomation("PUBLISH_FAILED", context);
}

export async function onResearchCompleted(context: AutomationTriggerContext & {
  researchId: string;
  summary?: string;
}): Promise<boolean> {
  return triggerAutomation("RESEARCH_COMPLETED", context);
}

export async function onScanCompleted(context: AutomationTriggerContext & {
  scanId: string;
  score?: number;
}): Promise<boolean> {
  return triggerAutomation("SCAN_COMPLETED", context);
}

export async function onRepurposeCompleted(context: AutomationTriggerContext & {
  repurposeId: string;
  clipCount?: number;
}): Promise<boolean> {
  return triggerAutomation("REPURPOSE_COMPLETED", context);
}

export async function onSourceVideoCompleted(context: AutomationTriggerContext & {
  sourceVideoId: string;
  clipCount?: number;
}): Promise<boolean> {
  return triggerAutomation("SOURCE_VIDEO_COMPLETED", context);
}

export async function onTrendsScanCompleted(context: AutomationTriggerContext & {
  trendsScanId: string;
  trendCount?: number;
}): Promise<boolean> {
  return triggerAutomation("TRENDS_SCAN_COMPLETED", context);
}

export async function onCompetitorIntelCompleted(context: AutomationTriggerContext & {
  competitorIntelId: string;
  competitorId: string;
}): Promise<boolean> {
  return triggerAutomation("COMPETITOR_INTEL_COMPLETED", context);
}

export async function onAdsIntelReportReady(context: AutomationTriggerContext & {
  adsIntelReportId: string;
  anomalyCount?: number;
}): Promise<boolean> {
  // The canonical event name is ADS_RECOMMENDATION_READY (web + domain
  // capabilities + the rule picker all use it). The old ADS_INTEL_REPORT_READY
  // spelling matched no rule, so every ads report silently fired into a void.
  return triggerAutomation("ADS_RECOMMENDATION_READY", {
    ...context,
    adsRecommendationId: context.adsIntelReportId,
  });
}

export async function onAnalystReportReady(context: AutomationTriggerContext & {
  analystReportId: string;
  alertCount?: number;
}): Promise<boolean> {
  return triggerAutomation("ANALYST_REPORT_READY", context);
}