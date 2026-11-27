import type { ApprovalStatus } from "@ai-marketing-os/db";
import { publishApprovedTarget } from "@ai-marketing-os/db";
import { Queue, Worker } from "bullmq";
import type { Job } from "bullmq";
import type IORedis from "ioredis";
import { prisma, Prisma } from "@ai-marketing-os/db";
import { getLLMGateway, hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import {
  aggregateAssetStatus,
  decideHeal,
  explainPublishError,
  isAssetTerminal,
  isNonRetryablePublishError,
  PUBLISHING_MAX_QUEUED,
  reviewAsset,
  SCHEDULER_TICK_LIMIT,
  withHealAttempt,
} from "@ai-marketing-os/domain";
import { getAdapterForPlatform } from "./publishing/platforms/registry";
import { validateOrRefreshToken } from "./publishing/token-refresh";
import { createConnection, errorMessage, lastStructuredUsage, llmModelLabel, recordUsage } from "./publishing/shared";
import { acquirePublishSlot } from "./publishing/rate-limit";
import { onPublishCompleted, onPublishFailed } from "./automations/events";
import {
  classifyPublishResult,
  decideFailureAction,
  shouldReleaseJobId,
} from "./publishing/outcome";
import {
  enqueuePublishJob,
  reclaimStuckPublishingTargets,
  releasePublishJobId,
} from "./publishing/recovery";

// ─── Feature 20/21: Publishing queue (worker side) ────────────────────────────
// Two job types — `review` (AI gate) and `publish` (adapter) — plus a
// repeatable `scheduler` that scans for due SCHEDULED targets and transforms
// them into publish jobs. Aggregates asset status after every target status
// change. Analytics polling (F25) lives in ./analytics/analytics-poll.ts and
// trend scanning (F29) in ./trends/trend-scan.ts — each on its own queue so
// features can be debugged independently.

export const PUBLISHING_QUEUE_NAME = "publishing";

export interface PublishReviewJobData {
  contentAssetId: string;
  organizationId: string;
}

export interface PublishJobData {
  publishTargetId: string;
  organizationId: string;
}

// ─── Worker factory ───────────────────────────────────────────────────────────
// Phase 4: bounded concurrency (PUBLISHING_CONCURRENCY, default 5) so a
// 1000-slot soak fans out across accounts instead of hammering one provider.

export function createPublishingWorker(
  connection: IORedis,
  queueName: string = PUBLISHING_QUEUE_NAME,
  opts?: { concurrency?: number },
): Worker {
  const concurrency = Math.max(
    1,
    opts?.concurrency ?? (Number(process.env.PUBLISHING_CONCURRENCY ?? 5) || 5),
  );
  const worker = new Worker(
    queueName,
    async (job) => {
      if (job.name === "review") {
        await handleReview(job.data as PublishReviewJobData);
      } else if (job.name === "publish") {
        await handlePublish(job as Job<PublishJobData>, job.data as PublishJobData, connection);
      } else if (job.name === "heal") {
        await handleHeal();
      } else if (job.name === "scheduler") {
        await handleScheduler();
      }
    },
    { connection, lockDuration: 300_000, concurrency },
  );

  // Stable job ids (`publish-<targetId>`) make double-clicks idempotent, but a
  // retained failed/completed job would make a later Retry a silent no-op.
  // Free the id as soon as the run is terminal. Non-final failures stay in
  // BullMQ so its own backoff retry can still run.
  worker.on("completed", (job) => {
    void job.remove().catch(() => {});
  });
  worker.on("failed", (job) => {
    if (!job) return;
    const release = shouldReleaseJobId({
      completed: false,
      attemptsMade: job.attemptsMade,
      attempts: Math.max(1, job.opts.attempts ?? 1),
    });
    if (release) void job.remove().catch(() => {});
  });

  return worker;
}

/** Phase 4.2: one JSON line per publish outcome — grep-able observability. */
function pubLog(
  outcome: string,
  fields: Record<string, string | number | boolean | null | undefined>,
): void {
  console.log(JSON.stringify({ svc: "publishing", outcome, ...fields }));
}

/** Adapter reported a retryable failure and BullMQ still has attempts left. */
class RetryablePublishError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RetryablePublishError";
  }
}

// ─── Ensure the repeatable scheduler is registered once ───────────────────────

export async function ensureSchedulerJob(connection: IORedis): Promise<void> {
  const queue = new Queue(PUBLISHING_QUEUE_NAME, {
    connection,
    defaultJobOptions: { removeOnComplete: true, removeOnFail: 200 },
  });
  await queue.upsertJobScheduler("publishing-scheduler", { every: 60_000 }, {
    name: "scheduler",
    data: {},
  }).catch(() => {});
  // Phase 4 self-heal: FAILED slots get a fix attempt every 15 minutes.
  await queue.upsertJobScheduler("publishing-heal", { every: 15 * 60_000 }, {
    name: "heal",
    data: {},
  }).catch(() => {});
  await queue.close().catch(() => {});
}

// ─── Review job ───────────────────────────────────────────────────────────────

async function handleReview(data: PublishReviewJobData): Promise<void> {
  const { contentAssetId, organizationId } = data;
  if (!contentAssetId || !organizationId) {
    throw new Error("review job requires contentAssetId and organizationId");
  }

  const asset = await prisma.contentAsset.findFirst({
    where: { id: contentAssetId, organizationId },
    include: {
      publishTargets: {
        include: { socialAccount: { select: { platform: true, displayName: true, username: true } } },
      },
    },
  });
  if (!asset) throw new Error(`Content asset ${contentAssetId} not found`);
  if (isAssetTerminal(asset.status)) {
    console.log(`[publishing] skipping review for ${contentAssetId}: already ${asset.status}`);
    return;
  }
  // Same-review dedupe: if the copy hasn't changed since the last AI review,
  // re-reviewing would just re-pay the call for the same verdict. Edits bump
  // updatedAt, so edited drafts still qualify for a fresh review.
  const existingReview = asset.review as { reviewedAt?: string } | null;
  if (existingReview?.reviewedAt) {
    const reviewedAt = new Date(existingReview.reviewedAt).getTime();
    if (asset.updatedAt.getTime() <= reviewedAt) {
      console.log(`[publishing] skipping review for ${contentAssetId}: unchanged since last review`);
      return;
    }
  }
  if (!hasLLMProviderConfigured()) {
    throw new Error("No LLM provider configured — review requires one.");
  }

  const target = asset.publishTargets[0];
  const channel = target?.socialAccount
    ? { platform: target.socialAccount.platform, displayName: target.socialAccount.displayName ?? target.socialAccount.username }
    : null;

  const started = Date.now();
  // Hoisted out of the try so the failure row can report what the rejected call
  // actually cost — a schema-validation failure spends the full prompt and a
  // full completion before it throws.
  const gateway = getLLMGateway();
  try {
    const review = await reviewAsset({
      layers: {
        asset: {
          type: asset.type,
          tone: asset.tone,
          hook: asset.hook,
          body: asset.body,
          pillar: asset.pillar,
          why: asset.why,
          meta: (asset.meta ?? undefined) as Record<string, unknown>,
        },
        channel,
      },
      generateStructuredOutput: gateway.generateStructuredOutput.bind(gateway),
    });
    recordUsage(organizationId, {
      feature: "publish-review",
      step: "review",
      model: llmModelLabel(),
      grounded: false,
      ...lastStructuredUsage(gateway),
      durationMs: Date.now() - started,
      success: true,
    });

    // Store review + flip to IN_REVIEW (skip-if-already-done).
    const reviewData = review as unknown as Prisma.InputJsonValue;
    await prisma.contentAsset.updateMany({
      where: { id: contentAssetId, status: { in: ["DRAFT", "IN_REVIEW"] } },
      data: { review: reviewData, status: "IN_REVIEW" },
    });

    console.log(`[publishing] review completed for ${contentAssetId}: ${review.verdict} (${review.score})`);
  } catch (error) {
    recordUsage(organizationId, {
      feature: "publish-review",
      step: "review",
      model: llmModelLabel(),
      grounded: false,
      ...lastStructuredUsage(gateway),
      durationMs: Date.now() - started,
      success: false,
    });
    throw error;
  }
}

// ─── Scheduler tick (scans SCHEDULED targets due now → PUBLISHING) ────────────

async function handleScheduler(): Promise<void> {
  const now = new Date();
  const queue = new Queue(PUBLISHING_QUEUE_NAME, {
    connection: createConnection(),
  });

  try {
    // Reclaim slots left PUBLISHING by a lost/crashed job before scanning.
    const reclaimed = await reclaimStuckPublishingTargets({
      queue,
      now,
      limit: SCHEDULER_TICK_LIMIT,
    });
    for (const contentAssetId of new Set(reclaimed.contentAssetIds)) {
      await recomputeAggregate(contentAssetId);
    }

    // Fetch all SCHEDULED targets with scheduledFor ≤ now in one page (bounded
    // scan; Phase 4.1 paces fan-out at SCHEDULER_TICK_LIMIT per tick so large
    // soaks drain steadily instead of bursting).
    const dueTargets = await prisma.publishTarget.findMany({
      // Channel kill-switch: paused (non-ACTIVE) accounts are never claimed —
      // their slots wait quietly until the channel is resumed.
      where: {
        status: "SCHEDULED",
        scheduledFor: { not: null, lte: now },
        socialAccount: { status: "ACTIVE" },
      },
      orderBy: { scheduledFor: "asc" },
      take: SCHEDULER_TICK_LIMIT,
      select: { id: true, organizationId: true },
    });

    if (dueTargets.length === 0) return;

    // Phase 4.2 backpressure: when the queue is already deep, skip the tick —
    // the next minute picks it up. Prevents a 1000-slot soak from burying Redis.
    const counts = await queue.getJobCounts("waiting", "delayed").catch(() => null);
    const queued = (counts?.waiting ?? 0) + (counts?.delayed ?? 0);
    if (queued >= PUBLISHING_MAX_QUEUED) {
      console.log(
        JSON.stringify({ svc: "publishing", outcome: "scheduler_backoff", queued }),
      );
      return;
    }

    for (const target of dueTargets) {
      // Claim (optimistic lock). This also handles idempotence.
      const claimed = await prisma.publishTarget.updateMany({
        where: { id: target.id, status: "SCHEDULED" },
        data: { status: "PUBLISHING", error: null },
      });
      if (claimed.count === 0) continue; // claimed by another tick / re-delivery

      try {
        // Stable id + removal of retained completed/failed jobs. A failed run
        // must never make the next attempt a silent no-op.
        const enqueued = await enqueuePublishJob(queue, {
          publishTargetId: target.id,
          organizationId: target.organizationId,
        });
        if (!enqueued.enqueued) {
          pubLog("enqueue_skipped", {
            publishTargetId: target.id,
            organizationId: target.organizationId,
            reason: enqueued.reason ?? "unknown",
          });
        }
      } catch (error) {
        await prisma.publishTarget
          .updateMany({
            where: { id: target.id, status: "PUBLISHING" },
            data: {
              status: "FAILED",
              error: `ENQUEUE_FAILED: ${errorMessage(error)} — the publish queue rejected this slot.`,
            },
          })
          .catch(() => {});
        pubLog("enqueue_failed", {
          publishTargetId: target.id,
          organizationId: target.organizationId,
          message: errorMessage(error),
        });
      }
    }
  } finally {
    await queue.close().catch(() => {});
  }
}

// ─── Publish job (adapter call → target + asset status recompute) ─────────────

async function handlePublish(
  job: Job<PublishJobData>,
  data: PublishJobData,
  redis: IORedis | null,
): Promise<void> {
  const { publishTargetId, organizationId } = data;
  const started = Date.now();

  const target = await prisma.publishTarget.findFirst({
    where: { id: publishTargetId, organizationId },
    include: {
      socialAccount: true,
      contentAsset: true,
      mediaAsset: true,
    },
  });
  // Phase 4.2 poison guard: a deleted target is not worth 3 retries.
  if (!target) {
    pubLog("skip_not_found", { publishTargetId, organizationId });
    return;
  }

  // A user Retry re-enqueues the same target, so FAILED is intentionally NOT
  // skipped here — only a genuinely published slot is terminal. PUBLISHING is
  // allowed through too: BullMQ re-delivery after a transient failure must run.
  if (target.status === "PUBLISHED") {
    console.log(`[publishing] skipping publish ${publishTargetId}: already PUBLISHED`);
    await recomputeAggregate(target.contentAssetId);
    return;
  }

  // Channel kill-switch (defense in depth — the scheduler already filters):
  // a paused channel's slots return to SCHEDULED, never stay stuck PUBLISHING.
  if (target.socialAccount.status !== "ACTIVE") {
    await prisma.publishTarget.updateMany({
      where: { id: publishTargetId, status: { in: ["PUBLISHING", "FAILED"] } },
      data: {
        status: "SCHEDULED",
        scheduledFor: new Date(Date.now() + 15 * 60_000),
        error: `CHANNEL_PAUSED: @${target.socialAccount.username} is ${target.socialAccount.status}; the slot waits for the channel to resume.`,
      },
    });
    pubLog("skipped_inactive", {
      publishTargetId,
      organizationId,
      platform: target.socialAccount.platform,
      accountId: target.socialAccount.id,
      accountStatus: target.socialAccount.status,
    });
    await recomputeAggregate(target.contentAssetId);
    return;
  }

  try {
    const adapter = getAdapterForPlatform(target.socialAccount.platform);

    // Phase 2: real OAuth tokens author content. Refresh expiring tokens
    // BEFORE the adapter runs; a dead/missing token marks the target FAILED
    // and the account DISCONNECTED (the DISCONNECTED path) instead of
    // retrying forever.
    const tokenCheck = await validateOrRefreshToken(target.socialAccount.id);
    if (!tokenCheck.ok) {
      await prisma.publishTarget.update({
        where: { id: publishTargetId },
        data: { status: "FAILED", error: `CREDENTIALS_MISSING: ${tokenCheck.reason ?? "no usable token"}` },
      });
      await prisma.socialAccount.updateMany({
        where: { id: target.socialAccount.id, status: { not: "DISCONNECTED" } },
        data: { status: "DISCONNECTED" },
      });
      console.warn(`[publishing] ${publishTargetId} failed (CREDENTIALS_MISSING): ${tokenCheck.reason}`);
      await recomputeAggregate(target.contentAssetId);
      return;
    }
    const accessToken = tokenCheck.token ?? target.socialAccount.token;

    // Phase 4.1 rate gate: per-platform, per-account sliding window. On
    // RATE_LIMITED the job is parked with delay — the target stays PUBLISHING
    // and no FAILED row is written, so the soak self-paces instead of burning
    // retries or spamming providers.
    const slot = await acquirePublishSlot(redis, target.socialAccount.platform, target.socialAccount.id);
    if (!slot.ok) {
      pubLog("rate_limited", {
        publishTargetId,
        organizationId,
        platform: target.socialAccount.platform,
        accountId: target.socialAccount.id,
        retryAfterMs: slot.retryAfterMs,
      });
      await job.moveToDelayed(Date.now() + slot.retryAfterMs);
      return;
    }



    const result = await publishApprovedTarget(organizationId, publishTargetId, async target => {
    // Compose caption: slot override (full final copy) > asset hook/body fallback.
    const caption =
      target.caption && target.caption.trim().length > 0
        ? target.caption
        : [target.contentAsset.hook, target.contentAsset.body]
            .filter(Boolean)
            .slice(0, 2)
            .join("\n\n");

    // Hashtags: slot override (array) or [].
    const hashtags = Array.isArray(target.hashtags)
      ? (target.hashtags as string[])
      : [];

    const cta = target.cta ?? undefined;

    // Media resolution order: mediaAssetId slot override → asset meta (url
    // captured from the composer) → none. MIME is best-effort: MediaAsset.kind
    // wins, then the composer-supplied mediaMime in asset meta.
    //
    // Local-file detection is OS-aware: Unix absolute paths (/…), Windows
    // absolute paths (C:\… / C:/…) and UNC paths (\\…) all resolve to disk
    // reads on the worker host. Anything else is treated as a remote URL.
    // (The old startsWith("/") check silently misclassified every Windows
    // path as a URL, so local publishes failed with MEDIA_UNAVAILABLE.)
    const assetMeta = (target.contentAsset.meta ?? {}) as Record<string, unknown>;
    const metaMediaUrl =
      typeof assetMeta.mediaUrl === "string" && assetMeta.mediaUrl.length > 0
        ? assetMeta.mediaUrl
        : undefined;
    const metaMediaMime =
      typeof assetMeta.mediaMime === "string" && assetMeta.mediaMime.length > 0
        ? assetMeta.mediaMime
        : undefined;
    const mediaPath =
      target.mediaAsset?.filePath ??
      target.mediaAsset?.url ??
      metaMediaUrl ??
      undefined;
    const isLocalPath =
      typeof mediaPath === "string" &&
      (/^([A-Za-z]:[\\/]|\\\\|\/)/.test(mediaPath) ||
        /^[A-Za-z]:/.test(mediaPath));
    const assetMediaKind = (target.mediaAsset?.meta as { mimeType?: unknown } | null)
      ?.mimeType;
    const mimeType =
      target.mediaAsset?.kind === "VIDEO"
        ? "video/mp4"
        : target.mediaAsset?.kind === "IMAGE"
          ? "image/jpeg"
          : typeof assetMediaKind === "string"
            ? assetMediaKind
            : metaMediaMime;

    return await adapter.publish({
      platform: target.socialAccount.platform,
      accountId: target.socialAccount.accountId,
      username: target.socialAccount.username,
      accountType: target.socialAccount.type,
      accessToken,
      media: {
        filePath: isLocalPath ? mediaPath : undefined,
        url: !isLocalPath ? mediaPath : undefined,
        mimeType,
      },
      caption,
      hashtags,
      cta,
    });

    });

    const outcome = classifyPublishResult(result);

    if (outcome.kind === "published") {
      const analytics = result.ok ? (result.analytics as Prisma.InputJsonValue | undefined) : undefined;
      await prisma.publishTarget.update({
        where: { id: publishTargetId },
        data: {
          status: "PUBLISHED",
          publishedAt: new Date(),
          externalPostId: outcome.externalPostId ?? null,
          analytics: analytics ?? Prisma.JsonNull,
          analyticsFetchedAt: result.ok && result.analytics ? new Date() : null,
          error: null,
        },
      });
      pubLog("published", {
        publishTargetId,
        organizationId,
        platform: target.socialAccount.platform,
        accountId: target.socialAccount.id,
        externalPostId: outcome.externalPostId ?? null,
        note: result.ok ? result.note : undefined,
        durationMs: Date.now() - started,
      });
      // Fire automation trigger
      await onPublishCompleted({
        organizationId,
        businessBrainId: target.contentAsset.businessBrainId ?? "",
        publishTargetId,
        platform: target.socialAccount.platform,
        postUrl: outcome.externalPostId ?? undefined,
      }).catch((e) => console.warn("[publishing] automation trigger failed:", e));
    } else if (outcome.kind === "not_public") {
      // The provider accepted the upload, but it is a draft/private post. It
      // MUST NOT be stored as PUBLISHED — the UI would claim a public post.
      const detail = `NOT_PUBLIC: ${outcome.detail}`;
      const analytics = {
        ...(result.ok ? (result.analytics ?? {}) : {}),
        delivery: outcome.delivery,
        publiclyVisible: false,
        detail: outcome.detail,
      } as Prisma.InputJsonValue;
      await prisma.publishTarget.update({
        where: { id: publishTargetId },
        data: {
          status: "FAILED",
          publishedAt: null,
          externalPostId: outcome.externalPostId ?? null,
          analytics,
          analyticsFetchedAt: new Date(),
          error: detail,
        },
      });
      pubLog("not_public", {
        publishTargetId,
        organizationId,
        platform: target.socialAccount.platform,
        accountId: target.socialAccount.id,
        delivery: outcome.delivery,
        durationMs: Date.now() - started,
      });
      await onPublishFailed({
        organizationId,
        businessBrainId: target.contentAsset.businessBrainId ?? "",
        publishTargetId,
        platform: target.socialAccount.platform,
        error: detail,
      }).catch((e) => console.warn("[publishing] automation trigger failed:", e));
    } else {
      const action = decideFailureAction({
        attemptsMade: job.attemptsMade,
        attempts: Math.max(1, job.opts.attempts ?? 1),
        retryable: outcome.retryable,
        nonRetryableCode:
          isNonRetryablePublishError(outcome.code) || outcome.code === "NOT_PUBLIC",
      });
      if (action === "retry") {
        // Leave the target PUBLISHING so the retried attempt is allowed to run.
        pubLog("retrying", {
          publishTargetId,
          organizationId,
          platform: target.socialAccount.platform,
          accountId: target.socialAccount.id,
          code: outcome.code,
          attempt: job.attemptsMade + 1,
          durationMs: Date.now() - started,
        });
        throw new RetryablePublishError(`${outcome.code}: ${outcome.message}`);
      }

      await prisma.publishTarget.update({
        where: { id: publishTargetId },
        data: { status: "FAILED", error: `${outcome.code}: ${outcome.message}` },
      });
      pubLog("failed", {
        publishTargetId,
        organizationId,
        platform: target.socialAccount.platform,
        accountId: target.socialAccount.id,
        code: outcome.code,
        durationMs: Date.now() - started,
      });
      // Auth failures disconnect the account so the registry tells the truth
      // (rose DISCONNECTED badge + "no token" guidance) instead of silently
      // re-queueing doomed publishes.
      if (outcome.code === "CREDENTIALS_MISSING") {
        await prisma.socialAccount.updateMany({
          where: { id: target.socialAccount.id, status: { not: "DISCONNECTED" } },
          data: { status: "DISCONNECTED" },
        });
      }
      console.warn(`[publishing] ${publishTargetId} failed (${outcome.code}): ${outcome.message}`);
      // Fire automation trigger
      await onPublishFailed({
        organizationId,
        businessBrainId: target.contentAsset.businessBrainId ?? "",
        publishTargetId,
        platform: target.socialAccount.platform,
        error: `${outcome.code}: ${outcome.message}`,
      }).catch((e) => console.warn("[publishing] automation trigger failed:", e));
    }
  } catch (error) {
    // A retryable adapter failure must propagate untouched: writing FAILED
    // here used to make the retried job skip as "terminal" and never run.
    if (error instanceof RetryablePublishError) throw error;

    const message = errorMessage(error);
    const code = /CREDENTIALS_MISSING|NOT_FOUND|VALIDATION_ERROR|NOT_PUBLIC/.test(message)
      ? message.split(":")[0]
      : "ADAPTER_ERROR";
    const action = decideFailureAction({
      attemptsMade: job.attemptsMade,
      attempts: Math.max(1, job.opts.attempts ?? 1),
      retryable: !isNonRetryablePublishError(code),
      nonRetryableCode: isNonRetryablePublishError(code),
    });

    if (action === "retry") {
      pubLog("retrying", {
        publishTargetId,
        organizationId,
        code,
        attempt: job.attemptsMade + 1,
        durationMs: Date.now() - started,
      });
      throw error;
    }

    await prisma.publishTarget
      .update({
        where: { id: publishTargetId },
        data: { status: "FAILED", error: `${code}: ${message}` },
      })
      .catch(() => {});
    pubLog("error", {
      publishTargetId,
      organizationId,
      code,
      retryable: !isNonRetryablePublishError(code),
      durationMs: Date.now() - started,
    });
    if (code === "CREDENTIALS_MISSING") {
      await prisma.socialAccount
        .updateMany({
          where: { id: target.socialAccount.id, status: { not: "DISCONNECTED" } },
          data: { status: "DISCONNECTED" },
        })
        .catch(() => {});
    }
  }

  await recomputeAggregate(target.contentAssetId);
}

// ─── Self-heal pass (repeatable every 15 min + on-demand via job) ─────────────
// Same shared policy as the web trigger (decideHeal): transient failures go
// back to SCHEDULED with a capped counter, dead credentials disconnect the
// account with guidance, poison failures wait for a human. Every fix writes
// an activityLog row so /activity narrates what the system did by itself.

async function handleHeal(): Promise<void> {
  const queue = new Queue(PUBLISHING_QUEUE_NAME, {
    connection: createConnection(),
  });
  try {
    // Reclaim slots abandoned in PUBLISHING (lost/crashed job) before looking
    // at FAILED rows. Without this they stay PUBLISHING forever.
    const reclaimed = await reclaimStuckPublishingTargets({ queue, limit: 25 });
    for (const contentAssetId of new Set(reclaimed.contentAssetIds)) {
      await recomputeAggregate(contentAssetId);
    }

    const dayAgo = new Date(Date.now() - 24 * 3_600_000);
    const failed = await prisma.publishTarget.findMany({
      where: { status: "FAILED", updatedAt: { gte: dayAgo } },
      orderBy: { updatedAt: "desc" },
      take: 25,
      include: {
        socialAccount: { select: { id: true, platform: true, username: true, status: true } },
      },
    });
    let healed = 0;
    for (const t of failed) {
      // Free the stable job id before any decision so a user Retry can enqueue.
      await releasePublishJobId(queue, t.id);

      // Drafts/private uploads are not failures a retry can fix — the user
      // must finish the post inside the provider. Never re-upload in a loop.
      if (t.error?.split(":")[0] === "NOT_PUBLIC") {
        pubLog("heal_waiting", { targetId: t.id, fix: "finish-in-provider" });
        continue;
      }

      const decision = decideHeal(t.error);
      const note = async (text: string) => {
        await prisma.activityLog
          .create({
            data: {
              organizationId: t.organizationId,
              businessBrainId: t.businessBrainId,
              entityType: "publish_target",
              entityId: t.id,
              action: "UPDATED",
              detail: { healer: true, note: text },
            },
          })
          .catch(() => {});
      };
      if (decision.kind === "human") {
        pubLog("heal_waiting", { targetId: t.id, hint: explainPublishError(t.error).title });
        continue;
      }
      if (decision.kind === "credential-check") {
        if (!t.socialAccount) continue;
        const check = await validateOrRefreshToken(t.socialAccount.id);
        if (check.ok) {
          await prisma.publishTarget.update({
            where: { id: t.id },
            data: { status: "SCHEDULED", scheduledFor: new Date(), error: withHealAttempt(t.error) },
          });
          await note(`Token refreshed for @${t.socialAccount.username} — slot rescheduled.`);
          healed += 1;
          pubLog("healed", { targetId: t.id, fix: "token-refresh" });
        } else {
          await prisma.socialAccount.updateMany({
            where: { id: t.socialAccount.id, status: { not: "DISCONNECTED" } },
            data: { status: "DISCONNECTED" },
          });
          await prisma.publishTarget.update({
            where: { id: t.id },
            data: {
              error: `CREDENTIALS_MISSING: ${check.reason ?? "no usable token"} — reconnect @${t.socialAccount.username}, then Retry.`,
            },
          });
          pubLog("heal_waiting", { targetId: t.id, fix: "disconnected-guidance" });
        }
        continue;
      }
      await prisma.publishTarget.update({
        where: { id: t.id },
        data: {
          status: "SCHEDULED",
          scheduledFor: new Date(Date.now() + decision.inMs),
          error: withHealAttempt(t.error),
        },
      });
      await note(`Transient failure — rescheduled in ${Math.round(decision.inMs / 60_000)} min.`);
      healed += 1;
      pubLog("healed", { targetId: t.id, fix: "reschedule" });
    }
    console.log(
      JSON.stringify({
        svc: "publishing",
        outcome: "heal_pass",
        scanned: failed.length,
        healed,
        reclaimed: reclaimed.reclaimed,
      }),
    );
  } finally {
    await queue.close().catch(() => {});
  }
}

async function recomputeAggregate(contentAssetId: string): Promise<void> {
  const targets = await prisma.publishTarget.findMany({
    where: { contentAssetId },
    select: { status: true },
  });
  const aggregate = aggregateAssetStatus(targets, "APPROVED");

  await prisma.contentAsset.updateMany({
    where: { id: contentAssetId, status: { not: aggregate as ApprovalStatus } },
    data: { status: aggregate as ApprovalStatus },
  });
}