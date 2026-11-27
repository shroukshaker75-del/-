import { Worker } from "bullmq";
import { readdir, readFile } from "node:fs/promises";
import * as path from "node:path";
import type IORedis from "ioredis";
import { prisma, Prisma } from "@ai-marketing-os/db";
import { getLLMGateway, hasLLMProviderConfigured, hasWhisperConfigured, WhisperGateway, LocalWhisperGateway, hasLocalTranscription, type WhisperSegment } from "@ai-marketing-os/ai";
import {
  cutClip,
  downloadYouTube,
  isCommandAvailable,
  mediaStorageDir,
  pickKeyMoments,
  probeDurationMs,
  writeMediaFile,
  TranscriptSchema,
} from "@ai-marketing-os/domain";
import type { Transcript } from "@ai-marketing-os/domain";
import { lastStructuredUsage } from "../publishing/shared";
import { onSourceVideoCompleted } from "../automations/events";

// ─── Feature 17: Existing Video → Reels worker ───────────────────────────────
// Drains the "source-video" queue and walks the SourceVideo row through its
// lifecycle — PENDING → DOWNLOADING (yt-dlp) / INGESTING (upload probe) →
// TRANSCRIBING (Whisper) → PLANNING (LLM key moments) → CUTTING (ffmpeg) →
// COMPLETED. Each stage is persisted on the row; a re-delivered job resumes
// at the first unfinished stage. Cuts become their own MediaAsset rows so the
// existing streaming route + gallery can play them.

export const SOURCE_VIDEO_QUEUE_NAME = "source-video";

export interface SourceVideoJobData {
  sourceVideoId: string;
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

export function createSourceVideoWorker(
  connection: IORedis,
  queueName: string = SOURCE_VIDEO_QUEUE_NAME,
): Worker<SourceVideoJobData> {
  const worker = new Worker<SourceVideoJobData>(
    queueName,
    async (job) => {
      const { sourceVideoId, organizationId } = job.data;
      if (!sourceVideoId || !organizationId) {
        throw new Error("source-video job requires sourceVideoId and organizationId");
      }

      const source = await prisma.sourceVideo.findFirst({
        where: { id: sourceVideoId, organizationId },
      });
      if (!source) {
        throw new Error(`Source video ${sourceVideoId} not found or not owned by org ${organizationId}`);
      }
      if (source.status === "COMPLETED" || source.status === "FAILED") {
        console.log(`[source-video] skipping ${sourceVideoId}: already ${source.status}`);
        return;
      }

      try {
        // ─── Stage 0: download (YouTube only) / ingest (upload) ───────────────
        let storagePath = source.storagePath;
        if (source.kind === "YOUTUBE" && source.sourceUrl) {
          await setStatus(source.id, "DOWNLOADING");
          if (!isCommandAvailable("yt-dlp")) {
            return await fail(source.id, "SOURCE_VIDEO_TOOL_MISSING", "yt-dlp is not installed — install it or upload the file directly.");
          }
          const outputRoot = path.join(mediaStorageDir(), organizationId);
          const template = path.join(outputRoot, `yt-src-${source.id}.%(ext)s`);
          try {
            await downloadYouTube(source.sourceUrl, template);
          } catch (error) {
            return await fail(source.id, "DOWNLOAD_ERROR", errorMessage(error));
          }
          storagePath = await resolveDownloadedPath(outputRoot, `yt-src-${source.id}`);
          await prisma.sourceVideo.update({ where: { id: source.id }, data: { storagePath } });
        }

        // ─── Stage 1: probe duration (both kinds) ─────────────────────────────
        if (!source.durationMs) {
          await setStatus(source.id, "INGESTING");
          if (!isCommandAvailable("ffprobe")) {
            return await fail(source.id, "SOURCE_VIDEO_TOOL_MISSING", "ffprobe is missing — the worker needs ffmpeg/ffprobe to inspect source videos.");
          }
          const durationMs = await probeDurationMs(storagePath);
          if (durationMs < 8000) {
            return await fail(source.id, "VIDEO_TOO_SHORT", `Source is ${Math.round(durationMs / 1000)}s — at least 8s is required for repurposing.`);
          }
          await prisma.sourceVideo.update({
            where: { id: source.id },
            data: { durationMs },
          });
          source.durationMs = durationMs;
        }

        // ─── Stage 2: transcribe (Python engine first, OpenAI Whisper fallback) ──
        if (!source.transcript) {
          await setStatus(source.id, "TRANSCRIBING");
          const localEngine = await hasLocalTranscription();
          if (!localEngine && !hasWhisperConfigured()) {
            return await fail(
              source.id,
              "TRANSCRIPTION_NOT_CONFIGURED",
              "No transcription engine available — either the local Python engine (apps/web/scripts/transcription-engine.py, openai-whisper) or OPENAI_API_KEY for Whisper is needed.",
            );
          }
          const started = Date.now();
          try {
            let result: { segments: WhisperSegment[]; language?: string; model: string };
            let modelLabel: string;
            if (localEngine) {
              result = await new LocalWhisperGateway().transcribeVideo(storagePath);
              modelLabel = result.model;
            } else {
              result = await new WhisperGateway().transcribeVideo(storagePath);
              modelLabel = result.model ?? "whisper-1";
            }
            const transcript: Transcript = result.segments.map((segment) => ({
              index: segment.index,
              startMs: segment.startMs,
              endMs: segment.endMs,
              text: segment.text,
            }));
            await prisma.sourceVideo.update({
              where: { id: source.id },
              data: { transcript: transcript as unknown as Prisma.InputJsonValue },
            });
            recordUsage(organizationId, {
              feature: "video-transcribe",
              step: "whisper",
              model: modelLabel,
              grounded: false,
              // Zero is correct here, unlike the structured sites below: Whisper
              // is billed by audio minutes and its gateways return no token
              // counts. Nothing to report is not the same as unreported spend.
              promptTokens: 0,
              completionTokens: 0,
              totalTokens: 0,
              durationMs: Date.now() - started,
              success: true,
            });
            source.transcript = transcript as unknown as Prisma.JsonValue;
          } catch (error) {
            return await fail(source.id, "TRANSCRIBE_FAILED", errorMessage(error));
          }
        }

        // ─── Stage 3: key moments (LLM) + create clip rows ────────────────────
        await setStatus(source.id, "PLANNING");
        const existingClips = await prisma.videoClip.count({ where: { sourceVideoId: source.id } });
        if (existingClips === 0) {
          if (!hasLLMProviderConfigured()) {
            return await fail(source.id, "LLM_NOT_CONFIGURED", "No LLM API key is set — key-moment picking needs one.");
          }
          const parsedTranscript = TranscriptSchema.safeParse(source.transcript);
          if (!parsedTranscript.success) {
            return await fail(source.id, "TRANSCRIPT_INVALID", "The stored transcript is unreadable — re-ingest the video.");
          }
          const started = Date.now();
          try {
            const gateway = getLLMGateway();
            const result = await pickKeyMoments({
              layers: {
                videoTitle: source.filename ?? undefined,
                transcript: parsedTranscript.data,
                durationMs: source.durationMs ?? 0,
              },
              generateStructuredOutput: gateway.generateStructuredOutput.bind(gateway),
            });
            recordUsage(organizationId, {
              feature: "video-key-moments",
              step: "pick",
              model: llmModelLabel(),
              grounded: false,
              ...lastStructuredUsage(gateway),
              durationMs: Date.now() - started,
              success: true,
            });
            const now = Date.now();
            await prisma.videoClip.createMany({
              data: result.segments.map((segment, i) => ({
                sourceVideoId: source.id,
                startMs: segment.startMs,
                endMs: segment.endMs,
                title: segment.title,
                hook: segment.hook,
                status: "PENDING",
                // Deterministic cut order — VideoClip has no ordinal column,
                // so createdAt is the tiebreaker (this counter lets the worker
                // cut in the picked order even when all rows share a second).
                createdAt: new Date(now + i),
              })),
            });
          } catch (error) {
            return await fail(source.id, "KEY_MOMENTS_FAILED", errorMessage(error));
          }
        }

        // ─── Stage 4: cut each clip (ffmpeg) ──────────────────────────────────
        const clips = await prisma.videoClip.findMany({
          where: { sourceVideoId: source.id },
          orderBy: { createdAt: "asc" },
        });
        if (clips.length === 0) {
          return await fail(source.id, "NO_CLIPS", "The key-moment picker produced no clips — re-ingest.");
        }
        if (!isCommandAvailable("ffmpeg")) {
          return await fail(source.id, "SOURCE_VIDEO_TOOL_MISSING", "ffmpeg is not installed — the worker needs it to cut reels.");
        }

        for (const clip of clips) {
          if (clip.status === "COMPLETED" || clip.status === "FAILED") continue;
          await prisma.videoClip.update({
            where: { id: clip.id },
            data: { status: "CUTTING", error: null },
          });
          try {
            const cutPath = await cutClip({
              input: storagePath,
              output: path.join(mediaStorageDir(), organizationId, `reel-${clip.id}.mp4`),
              startMs: clip.startMs,
              endMs: clip.endMs,
            });
            const bytes = await readFileBytes(cutPath);
            const { filePath, url } = await writeMediaFile(organizationId, clip.id, "mp4", bytes);

            const measure = await tryProbeDuration(cutPath);
            const asset = await prisma.mediaAsset.create({
              data: {
                organizationId,
                businessBrainId: source.businessBrainId,
                kind: "VIDEO",
                type: "INSTAGRAM_REEL",
                status: "COMPLETED",
                prompt: `Reel cut of a ${(source.durationMs ?? 0) / 1000}s source video (${source.kind.toLowerCase()}) — "${clip.title}". Credit: verbatim transcript slice ${clip.startMs}-${clip.endMs}ms.`,
                url,
                filePath,
                evidence: {
                  sourceVideoId: source.id,
                  startMs: clip.startMs,
                  endMs: clip.endMs,
                  vertical: true,
                } as unknown as Prisma.InputJsonValue,
                meta: {
                  sourceVideoId: source.id,
                  startMs: clip.startMs,
                  endMs: clip.endMs,
                  vertical: "9:16",
                  title: clip.title,
                  hook: clip.hook,
                  durationSeconds: measure,
                  actions: "reel-cut",
                } as unknown as Prisma.InputJsonValue,
              },
              select: { id: true },
            });

            await prisma.videoClip.update({
              where: { id: clip.id },
              data: { status: "COMPLETED", mediaAssetId: asset.id, filePath },
            });
          } catch (error) {
            await prisma.videoClip.update({
              where: { id: clip.id },
              data: { status: "FAILED", error: errorMessage(error) },
            });
            await prisma.sourceVideo
              .update({ where: { id: source.id }, data: { status: "FAILED", error: `A reel cut failed: ${errorMessage(error)}` } })
              .catch(() => {});
            throw error;
          }
        }

        // ─── All clips cut → COMPLETED ─────────────────────────────────────────
        await prisma.sourceVideo.update({
          where: { id: source.id },
          data: { status: "COMPLETED", error: null },
        });

        // Fire automation trigger
        await onSourceVideoCompleted({
          organizationId,
          businessBrainId: source.businessBrainId,
          sourceVideoId: source.id,
          clipCount: clips.length,
        }).catch((e) => console.warn("[source-video] automation trigger failed:", e));

        console.log(`[source-video] ${source.id} completed ${clips.length} reels for org ${organizationId}`);
      } catch (error) {
        await prisma.sourceVideo
          .update({ where: { id: sourceVideoId }, data: { status: "FAILED", error: errorMessage(error) } })
          .catch(() => {});
        throw error;
      }
    },
    { connection, lockDuration: 900_000 },
  );

  return worker;
}

// ─── Small helpers ───────────────────────────────────────────────────────────

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function setStatus(id: string, status: "DOWNLOADING" | "INGESTING" | "TRANSCRIBING" | "PLANNING"): Promise<void> {
  await prisma.sourceVideo.update({ where: { id }, data: { status } });
}

async function fail(id: string, code: string, message: string): Promise<void> {
  await prisma.sourceVideo.update({
    where: { id },
    data: { status: "FAILED", error: `${code}: ${message}` },
  });
  console.warn(`[source-video] ${id} failed (${code}): ${message}`);
}

/** Resolves the actual file yt-dlp wrote (template had a star-ext). */
async function resolveDownloadedPath(dir: string, prefix: string): Promise<string> {
  const entries = await readdir(dir);
  const match = entries.find((entry) => entry.startsWith(prefix));
  if (!match) throw new Error(`yt-dlp finished but no file matching ${prefix} was found`);
  return path.join(dir, match);
}

async function readFileBytes(filePath: string): Promise<Buffer> {
  return readFile(filePath);
}

/** Best-effort duration read for the reel meta (mirrors the clips row). */
async function tryProbeDuration(filePath: string): Promise<number | null> {
  try {
    const durationMs = await probeDurationMs(filePath);
    return Math.round(durationMs / 1000);
  } catch {
    return null;
  }
}

function llmModelLabel(): string {
  const provider = process.env.AI_PROVIDER?.trim();
  const providerModel = provider ? process.env[`${provider.toUpperCase()}_MODEL`] : undefined;
  return providerModel?.trim() || process.env.AI_MODEL?.trim() || "default";
}