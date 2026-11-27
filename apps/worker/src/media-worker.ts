import { Worker } from "bullmq";
import type IORedis from "ioredis";
import { prisma, Prisma } from "@ai-marketing-os/db";
import {
  DEFAULT_VIDEO_MODEL,
  GeminiVideoGateway,
  hasLLMProviderConfigured,
  pollVideoOperation,
} from "@ai-marketing-os/ai";
import { writeMediaFile } from "@ai-marketing-os/domain";
import { onVideoCompleted, onVideoFailed } from "./worker-automation";

// ─── Media-video worker (Feature 15) ─────────────────────────────────────────
// Drains the "media-video" queue: runs the Veo long-running generation for a
// PENDING MediaAsset, polls the operation (≤10 min @ 10s), writes the mp4 to
// storage and flips the row to COMPLETED (or FAILED + error message).
// Idempotent per asset: a row that is already COMPLETED is skipped, so a
// re-delivered job never double-spends.

/** Prisma-backed usage sink (fire-and-forget, mirrors research-worker). */
function recordUsage(organizationId: string, entry: {
  feature: string;
  step?: string;
  model: string;
  grounded: boolean;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  durationMs: number;
  success: boolean;
  /** Provider stop reason, when reported. */
  finishReason?: string;
  /** AI credits this render cost (0 on failure — the reservation is refunded). */
  credits?: number;
}): void {
  void prisma.aiUsage
    .create({
      data: {
        organizationId,
        feature: entry.feature,
        step: entry.step ?? null,
        model: entry.model,
        grounded: entry.grounded,
        cached: false,
        promptTokens: entry.promptTokens,
        completionTokens: entry.completionTokens,
        totalTokens: entry.totalTokens,
        durationMs: entry.durationMs,
        success: entry.success,
        finishReason: entry.finishReason ?? null,
        credits: entry.success ? (entry.credits ?? 0) : 0,
      },
    })
    .catch(() => {
      // Metering failures are swallowed by design.
    });
}

/**
 * Refund a video reservation when the render fails. The web route reserved at
 * enqueue and linked the ledger row to the asset id; find that row and give
 * the credits back. Best-effort: metering must never fail the job beyond the
 * generation error itself.
 */
async function refundVideoReservation(organizationId: string, assetId: string): Promise<number> {
  try {
    const spend = await prisma.aiCreditLedger.findFirst({
      where: { organizationId, reason: "usage", feature: "media-video", referenceId: assetId },
      select: { id: true, amount: true },
    });
    if (!spend) return 0;
    const cost = Math.abs(Math.min(0, spend.amount));
    if (cost <= 0) return 0;
    await prisma.$transaction([
      prisma.aiCreditWallet.updateMany({
        where: { organizationId },
        data: { balance: { increment: cost } },
      }),
      prisma.aiCreditLedger.create({
        data: { organizationId, amount: cost, reason: "refund", feature: "media-video", referenceId: spend.id },
      }),
    ]);
    return cost;
  } catch {
    return 0;
  }
}

function videoCostFor(format: string): number {
  // Mirrors the web route's SHORT → 500 / LONG → 1000 split without importing
  // web-only lib code into the worker.
  return format === "LONG" ? 1000 : 500;
}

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

export function createMediaVideoWorker(
  connection: IORedis,
  queueName: string = MEDIA_VIDEO_QUEUE_NAME,
): Worker<MediaVideoJobData> {
  const worker = new Worker<MediaVideoJobData>(
    queueName,
    async (job) => {
      const { assetId, organizationId, prompt, format, durationSeconds, aspectRatio } = job.data;

      if (!assetId || !organizationId) {
        throw new Error("media-video job requires assetId and organizationId");
      }
      if (!prompt) {
        throw new Error("media-video job requires a prompt");
      }

      // Idempotency: skip if this asset was already completed.
      const existing = await prisma.mediaAsset.findFirst({
        where: { id: assetId, status: "COMPLETED" },
        select: { id: true },
      });
      if (existing) {
        console.log(`[media] skipping video ${assetId}: already completed`);
        return;
      }

      if (!hasLLMProviderConfigured()) {
        throw new Error("LLM not configured — set AI_PROVIDER + provider key for the media-video worker");
      }

      // Snapshot the row's meta before generating: it carries the original
      // request (format, requestedDurationSeconds) and, once the operation
      // starts, the gateway's operationName for cross-restart resume.
      const prior = await prisma.mediaAsset.findFirst({
        where: { id: assetId },
        select: { meta: true },
      });
      let priorMeta = (prior?.meta ?? {}) as Record<string, unknown>;

      const started = Date.now();

      try {
        const gateway = new GeminiVideoGateway();
        const model = DEFAULT_VIDEO_MODEL;
        const response = await gateway.generate(prompt, {
          aspectRatio,
          durationSeconds,
          model,
        });
        const operationName = readOperationName(response.metadata);
        if (!operationName) {
          throw new Error("Video gateway returned no operation name");
        }

        // Persist the operation name before the (long) poll so a crash or
        // redeploy mid-poll can resume instead of re-spending generation.
        priorMeta = { ...priorMeta, operationName };
        await prisma.mediaAsset
          .update({
            where: { id: assetId },
            data: { meta: priorMeta as unknown as Prisma.InputJsonValue },
          })
          .catch((metaError) => {
            console.warn("[media] failed to persist operation name:", metaError);
          });

        // Veo 3.1 Fast can take up to 30 minutes on free/slow tiers.
        // Match the frontend's 30-minute PENDING_TIMEOUT_MS to avoid premature failure.
        const result = await pollVideoOperation(operationName, {
          timeoutMs: 30 * 60 * 1000, // 30 minutes
          intervalMs: 10000,
        });

        const bytes = Buffer.from(result.base64, "base64");
        if (bytes.length === 0) {
          throw new Error("Video generation returned empty bytes");
        }
        const { filePath, url } = await writeMediaFile(organizationId, assetId, "mp4", bytes);
        const contentType = result.mimeType || "video/mp4";

        await prisma.mediaAsset.update({
          where: { id: assetId },
          data: {
            status: "COMPLETED",
            url,
            filePath,
            error: null,
            meta: {
              ...priorMeta,
              model,
              contentType,
              format,
              durationSeconds,
            } as unknown as Prisma.InputJsonValue,
          },
        });

        recordUsage(organizationId, {
          feature: "media-video",
          model,
          grounded: false,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          durationMs: Date.now() - started,
          success: true,
          credits: videoCostFor(format),
        });

        // Fire automation trigger for completed video
        // Check if this asset is part of a video project/variant
        const variant = await prisma.videoVariant.findFirst({
          where: { mediaAssetId: assetId },
          select: { id: true, projectId: true, key: true, hookType: true },
        });
        const project = variant ? await prisma.videoProject.findUnique({
          where: { id: variant.projectId },
          select: { id: true, organizationId: true, businessBrainId: true },
        }) : null;
        if (project) {
          await onVideoCompleted({
            organizationId: project.organizationId,
            businessBrainId: project.businessBrainId,
            videoProjectId: project.id,
            videoVariantId: variant!.id,
            videoUrl: url,
          }).catch((e) => console.warn("[media] automation trigger failed:", e));
        }

        console.log(
          `[media] completed video ${assetId} for org ${organizationId} ` +
            `(${bytes.length} bytes, ${Math.round((Date.now() - started) / 1000)}s)`,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : "Video generation failed";
        console.error(`[media] video ${assetId} failed:`, message);

        await prisma.mediaAsset
          .update({
            where: { id: assetId },
            data: { status: "FAILED", error: message },
          })
          .catch((dbError) => {
            console.error("[media] failed to record video failure:", dbError);
          });

        recordUsage(organizationId, {
          feature: "media-video",
          model: DEFAULT_VIDEO_MODEL,
          grounded: false,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          durationMs: Date.now() - started,
          success: false,
        });

        // The web route reserved credits at enqueue — give them back, since the
        // customer got no video.
        await refundVideoReservation(organizationId, assetId);

        // Fire automation trigger for failed video
        const variant = await prisma.videoVariant.findFirst({
          where: { mediaAssetId: assetId },
          select: { id: true, projectId: true },
        });
        const project = variant ? await prisma.videoProject.findUnique({
          where: { id: variant.projectId },
          select: { id: true, organizationId: true, businessBrainId: true },
        }) : null;
        if (project) {
          await onVideoFailed({
            organizationId: project.organizationId,
            businessBrainId: project.businessBrainId,
            videoProjectId: project.id,
            error: message,
          }).catch((e) => console.warn("[media] automation trigger failed:", e));
        }

        // One attempt only: regeneration spends real provider quota, and the
        // UI already shows the row FAILED with the error. A re-request creates
        // a fresh row.
        throw error;
      }
    },
    // A video job may poll for up to 30 minutes (plus generation headroom);
    // the default 30s BullMQ lock would expire mid-job and let a second
    // worker re-run — and re-spend — the same generation. Extend it here.
    // (Jobs default to attempts: 1; the UI already surfaces the row FAILED.)
    { connection, lockDuration: 35 * 60 * 1000 },
  );

  return worker;
}

function readOperationName(metadata: Record<string, unknown> | undefined): string | null {
  if (!metadata) return null;
  return typeof metadata.operationName === "string" ? metadata.operationName : null;
}
