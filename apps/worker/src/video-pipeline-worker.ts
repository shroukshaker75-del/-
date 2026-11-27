import { Worker, Queue } from "bullmq";
import type IORedis from "ioredis";
import { prisma, Prisma } from "@ai-marketing-os/db";
import { getLLMGateway, hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import {
  buildVideoPrompt,
  runScenePlan,
  runVideoHookPlan,
  type VideoHookVariant,
  type VideoScene,
} from "@ai-marketing-os/domain";
import { MEDIA_VIDEO_QUEUE_NAME, type MediaVideoJobData } from "./media-worker";
import { lastStructuredUsage } from "./publishing/shared";
import { onVideoCompleted, onVideoFailed } from "./worker-automation";

// ─── Feature 16: Script → Video pipeline worker ──────────────────────────────
// Drains the "video-pipeline" queue. One job owns the whole pipeline for a
// project: evidence → 4 hook variants (one ContentAsset SCRIPT each) → scene
// plan per variant → one media-video render job per variant. Idempotent by
// state: terminal variants are skipped; a re-delivered job resumes at the
// first unfinished stage (missing script → plan it; missing render → enqueue).

export const VIDEO_PIPELINE_QUEUE_NAME = "video-pipeline";

export interface VideoPipelineJobData {
  projectId: string;
  organizationId: string;
}

/** Prisma-backed usage sink (fire-and-forget, mirrors media-worker). */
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
      },
    })
    .catch(() => {
      // Metering failures are swallowed by design.
    });
}

type ProjectWithVariants = Prisma.VideoProjectGetPayload<{
  include: { variants: true };
}>;

export function createVideoPipelineWorker(
  connection: IORedis,
  queueName: string = VIDEO_PIPELINE_QUEUE_NAME,
): Worker<VideoPipelineJobData> {
  const worker = new Worker<VideoPipelineJobData>(
    queueName,
    async (job) => {
      const { projectId, organizationId } = job.data;
      if (!projectId || !organizationId) {
        throw new Error("video-pipeline job requires projectId and organizationId");
      }

      const project = await prisma.videoProject.findFirst({
        where: { id: projectId, organizationId },
        include: { variants: true },
      });
      if (!project) {
        throw new Error(`Video project ${projectId} not found or not owned by org ${organizationId}`);
      }
      if (project.status === "COMPLETED" || project.status === "FAILED") {
        console.log(`[pipeline] skipping project ${projectId}: already ${project.status}`);
        return;
      }

      if (!hasLLMProviderConfigured()) {
        throw new Error("LLM not configured — set an API key for the video-pipeline worker");
      }
      const gateway = getLLMGateway();

      try {
        // ─── Idempotent skip: every variant already terminal ─────────────────
        const anyOpen = project.variants.some(
          (variant) => variant.status !== "COMPLETED" && variant.status !== "FAILED",
        );
        if (project.variants.length > 0 && !anyOpen) return;

        await prisma.videoProject.update({
          where: { id: projectId },
          data: { status: "RUNNING", error: null },
        });

        const evidence = await gatherPipelineEvidence(organizationId);
        const strategy = await prisma.marketingStrategy.findFirst({
          where: { id: project.strategyId, organizationId, status: "APPROVED" },
        });
        const pillars = parsePillars(strategy?.contentPillars ?? null);

        // ─── Stage 1: hook variants for variants missing a script ─────────────
        const missingScript = project.variants.filter((variant) => !variant.contentAssetId);
        if (missingScript.length > 0) {
          const started = Date.now();
          let planned: VideoHookVariant[];
          try {
            const result = await runVideoHookPlan({
              layers: {
                brain: evidence.brain,
                brandBook: evidence.brandBook,
                strategy,
                personas: evidence.personas,
                products: evidence.products,
                brief: project.brief,
                name: project.name,
                format: project.format,
                videoType: project.videoType,
              },
              pillars,
              warnings: evidence.warnings,
              generateStructuredOutput: gateway.generateStructuredOutput.bind(gateway),
            });
            planned = result.variants;
            recordUsage(organizationId, {
              feature: "video-pipeline",
              step: "hook-plan",
              model: modelLabel(),
              grounded: false,
              ...lastStructuredUsage(gateway),
              durationMs: Date.now() - started,
              success: true,
            });
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            for (const variant of missingScript) {
              await prisma.videoVariant.update({
                where: { id: variant.id },
                data: { status: "FAILED", error: message },
              });
            }
            throw new Error(`Hook plan generation failed for project ${projectId}: ${message}`);
          }

          for (const variant of planned) {
            const target = project.variants.find((row) => row.key === variant.key);
            if (!target || target.contentAssetId) continue;
            const asset = await prisma.contentAsset.create({
              data: {
                organizationId,
                businessBrainId: project.businessBrainId,
                strategyId: project.strategyId,
                type: "SCRIPT",
                tone: variant.tone,
                hook: variant.hook,
                body: variant.script,
                why: variant.rationale,
                pillar: variant.pillar,
                status: "DRAFT",
                meta: {
                  projectId,
                  variantKey: variant.key,
                  hookType: variant.hookType,
                } as unknown as Prisma.InputJsonValue,
                evidence: {
                  strategyId: project.strategyId,
                  personaIds: evidence.personas.map((persona) => persona.id),
                  ...(evidence.brandBook ? { brandBookId: evidence.brandBook.id } : {}),
                } as unknown as Prisma.InputJsonValue,
              },
              select: { id: true, body: true },
            });
            await prisma.videoVariant.update({
              where: { id: target.id },
              data: {
                hook: variant.hook,
                hookType: variant.hookType,
                scriptBody: asset.body,
                contentAssetId: asset.id,
              },
            });
          }

          // Re-read so the render loop sees fresh rows (resume safety).
          const refreshed = await prisma.videoProject.findFirst({
            where: { id: projectId, organizationId },
            include: { variants: true },
          });
          if (refreshed) {
            project.variants = refreshed.variants as ProjectWithVariants["variants"];
          }
        }

        // ─── Stages 2-3: scene plan + render per open variant ─────────────────
        for (const variant of project.variants) {
          if (variant.status === "COMPLETED" || variant.status === "FAILED") continue;
          if (variant.status === "RENDERING" && variant.mediaAssetId) continue;

          let scenes: VideoScene[];
          try {
            const started = Date.now();
            const sceneResult = await runScenePlan({
              layers: {
                brain: evidence.brain,
                brandBook: evidence.brandBook,
                personas: evidence.personas,
                brief: project.brief,
                format: project.format,
                videoType: project.videoType,
                variant: {
                  key: variant.key,
                  hookType: variant.hookType,
                  hook: variant.hook,
                  script: variant.scriptBody,
                  pillar: firstPillar(pillars),
                  tone: "",
                },
              },
              generateStructuredOutput: gateway.generateStructuredOutput.bind(gateway),
            });
            recordUsage(organizationId, {
              feature: "video-pipeline",
              step: "scene-plan",
              model: modelLabel(),
              grounded: false,
              ...lastStructuredUsage(gateway),
              durationMs: Date.now() - started,
              success: true,
            });
            scenes = sceneResult.scenes;
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            await prisma.videoVariant.update({
              where: { id: variant.id },
              data: { status: "FAILED", error: message },
            });
            continue;
          }

          const mediaPrompt = buildVideoPrompt({
            brain: evidence.brain,
            brandBook: evidence.brandBook ?? undefined,
            strategy,
            personas: evidence.personas,
            products: evidence.products,
            type: project.videoType,
            format: project.format,
            brief: scenePromptBrief(project, variant, scenes),
          });

          const asset = await prisma.mediaAsset.create({
            data: {
              organizationId,
              businessBrainId: project.businessBrainId,
              strategyId: project.strategyId,
              kind: "VIDEO",
              type: project.videoType,
              status: "PENDING",
              prompt: mediaPrompt,
              contentAssetId: variant.contentAssetId,
              evidence: {
                strategyId: project.strategyId,
                projectId,
                variantKey: variant.key,
                personaIds: evidence.personas.map((persona) => persona.id),
                ...(evidence.brandBook ? { brandBookId: evidence.brandBook.id } : {}),
              } as unknown as Prisma.InputJsonValue,
              meta: {
                projectId,
                variantKey: variant.key,
                actions: "pipeline",
              } as unknown as Prisma.InputJsonValue,
            },
            select: { id: true },
          });

          const enqueued = await enqueueMediaVideo(project, asset.id, mediaPrompt, variant, scenes);
          if (!enqueued) {
            await prisma.videoVariant.update({
              where: { id: variant.id },
              data: {
                status: "FAILED",
                error: "MEDIA_QUEUE_UNAVAILABLE — the render queue (Redis) is down.",
              },
            });
            await prisma.mediaAsset.delete({ where: { id: asset.id } }).catch(() => {
              // Cleanup best-effort.
            });
            continue;
          }

          await prisma.videoVariant.update({
            where: { id: variant.id },
            data: {
              status: "RENDERING",
              error: null,
              mediaAssetId: asset.id,
              meta: mergeMeta(variant.meta, { scenes }),
            },
          });
        }

        console.log(`[pipeline] project ${projectId}: stages enqueued for org ${organizationId}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await prisma.videoProject
          .update({ where: { id: projectId }, data: { status: "FAILED", error: message } })
          .catch(() => {});
        // Fire automation trigger for failed project
        const failedProject = await prisma.videoProject.findUnique({
          where: { id: projectId },
          select: { organizationId: true, businessBrainId: true },
        });
        if (failedProject) {
          await onVideoFailed({
            organizationId: failedProject.organizationId,
            businessBrainId: failedProject.businessBrainId,
            videoProjectId: projectId,
            error: message,
          }).catch((e) => console.warn("[pipeline] automation trigger failed:", e));
        }
        throw error;
      }
    },
    { connection, lockDuration: 600_000 },
  );

  return worker;
}

// ─── Evidence + helpers ──────────────────────────────────────────────────────

type PersonaRow = Prisma.CustomerPersonaGetPayload<Record<string, never>>;
type ProductRow = Prisma.ProductGetPayload<Record<string, never>>;

interface PipelineEvidenceGathered {
  brain: Prisma.BusinessBrainGetPayload<Record<string, never>>;
  brandBook: Prisma.BrandBookGetPayload<Record<string, never>> | null;
  personas: PersonaRow[];
  products: ProductRow[];
  warnings: string[];
}

async function gatherPipelineEvidence(organizationId: string): Promise<PipelineEvidenceGathered> {
  const brain = await prisma.businessBrain.findFirst({ where: { organizationId } });
  if (!brain) {
    throw new Error("Business brain not found for organization");
  }
  const [brandBook, personas, products] = await Promise.all([
    prisma.brandBook.findFirst({
      where: { organizationId, status: "APPROVED" },
      orderBy: { approvedAt: "desc" },
    }),
    prisma.customerPersona.findMany({
      where: { organizationId, status: "COMPLETED" },
      orderBy: { createdAt: "desc" },
      take: 6,
    }),
    prisma.product.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take: 5 }),
  ]);
  const warnings: string[] = [];
  if (!brandBook) warnings.push("No approved brand book yet — variant voice defaults to the strategy.");
  if (personas.length === 0) warnings.push("No personas generated yet — hooks rely on strategy evidence only.");
  if (products.length === 0) warnings.push("No products recorded yet — scripts lean on the brief.");
  return { brain, brandBook, personas, products, warnings };
}

function parsePillars(contentPillars: Prisma.JsonValue | null): string[] {
  if (!Array.isArray(contentPillars)) return [];
  const pillars: string[] = [];
  for (const item of contentPillars) {
    if (item && typeof item === "object" && typeof (item as { pillar?: unknown }).pillar === "string") {
      pillars.push((item as { pillar: string }).pillar);
    }
  }
  return pillars;
}

function firstPillar(pillars: string[]): string {
  return pillars[0] ?? "";
}

/** Compose the render brief from the project + variant + scene beats. */
function scenePromptBrief(
  project: { brief: string; name: string },
  variant: { key: string; hookType: string; hook: string; scriptBody: string },
  scenes: VideoScene[],
): string {
  const sceneLines = scenes
    .map(
      (scene) =>
        `Scene ${scene.index + 1} (${scene.durationSeconds}s) — ${scene.title}. Visual: ${scene.visual}. ` +
        `Caption on screen: ${scene.caption}${scene.onScreenText ? ` / ${scene.onScreenText}` : ""}.`,
    )
    .join("\n");
  return [
    `Pipeline project "${project.name}" — variant ${variant.key.toUpperCase()} (${variant.hookType}).`,
    `Hook: ${variant.hook}`,
    `Script: ${variant.scriptBody}`,
    "",
    "Shot plan (in order — enact it beat by beat, keeping captions readable):",
    sceneLines,
    "",
    `Original campaign brief: ${project.brief}`,
  ].join("\n");
}

/** Enqueue the render job on the shared media-video queue (process-agnostic). */
async function enqueueMediaVideo(
  project: { businessBrainId: string; organizationId: string; format: string },
  assetId: string,
  prompt: string,
  variant: { key: string },
  scenes: VideoScene[],
): Promise<boolean> {
  const queue = new Queue<MediaVideoJobData>(MEDIA_VIDEO_QUEUE_NAME, {
    connection: { url: process.env.REDIS_URL ?? "redis://localhost:6379", maxRetriesPerRequest: null },
  });
  try {
    const totalSeconds = scenes.reduce((sum, scene) => sum + (scene.durationSeconds ?? 0), 0);
    const cap = project.format === "LONG" ? 30 : 8;
    await queue.add(
      MEDIA_VIDEO_QUEUE_NAME,
      {
        assetId,
        organizationId: project.organizationId,
        businessBrainId: project.businessBrainId,
        prompt,
        type: "pipeline-variant",
        format: project.format,
        durationSeconds: Math.min(cap, Math.max(1, totalSeconds)),
        aspectRatio: project.format === "LONG" ? "16:9" : "9:16",
      },
      { removeOnComplete: 100, removeOnFail: 500 },
    );
    return true;
  } catch {
    return false;
  } finally {
    await queue.close().catch(() => {});
  }
}

function mergeMeta(meta: Prisma.JsonValue | null, extra: Record<string, unknown>): Prisma.InputJsonValue {
  const base = meta && typeof meta === "object" && !Array.isArray(meta) ? (meta as Record<string, unknown>) : {};
  return { ...base, ...extra } as Prisma.InputJsonValue;
}

function modelLabel(): string {
  const provider = process.env.AI_PROVIDER?.trim();
  const providerModel = provider ? process.env[`${provider.toUpperCase()}_MODEL`] : undefined;
  return providerModel?.trim() || process.env.AI_MODEL?.trim() || "default";
}