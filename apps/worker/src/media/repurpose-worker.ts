import { Worker } from "bullmq";
import { readFile } from "node:fs/promises";
import * as path from "node:path";
import type IORedis from "ioredis";
import { prisma, Prisma } from "@ai-marketing-os/db";
import { getLLMGateway, hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import { lastStructuredUsage } from "../publishing/shared";
import {
  buildChannelPackInputs,
  cutClip,
  deriveSourceTopic,
  isCommandAvailable,
  mediaStorageDir,
  planClipPack,
  probeDurationMs,
  runContentFactory,
  summarizeVideo,
  TranscriptSchema,
  writeMediaFile,
  isClipTerminal,
  isRepurposeTerminal,
  RepurposeSummarySchema,
  type ClipPackItem,
  type RepurposeSummary,
} from "@ai-marketing-os/domain";
import type { ContentAssetCore } from "@ai-marketing-os/domain";
import { onRepurposeCompleted } from "../automations/events";

// ─── Feature 18: YouTube URL → Content Factory worker ────────────────────────
// Drains the "repurpose" queue and walks a RepurposeProject through three
// staged outputs on top of a COMPLETED SourceVideo:
//   summary (LLM → stored on SourceVideo.summary)
//   → clip pack (LLM: 3-10 moments with title/hook/caption/description/
//     hashtags → VideoClip rows → ffmpeg 9:16 cuts → MediaAsset rows)
//   → channel pack (existing factory engine, grounded on the summary + clips,
//     strategyId NULL, asset pillar = the derived source topic)
// Each stage is persisted; a re-delivered job resumes at the first unfinished
// stage (skip-if-terminal, mirrors source-video-worker).

export const REPURPOSE_QUEUE_NAME = "repurpose";

export interface RepurposeJobData {
  repurposeId: string;
  organizationId: string;
  /** How many clips to cut (0 = editorial-only, skip clips). Defaults to 4. */
  clipCount?: number;
}

/** Prisma-backed usage sink (fire-and-forget, mirrors the other workers). */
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
    .catch(() => {});
}

export function createRepurposeWorker(
  connection: IORedis,
  queueName: string = REPURPOSE_QUEUE_NAME,
): Worker<RepurposeJobData> {
  const worker = new Worker<RepurposeJobData>(
    queueName,
    async (job) => {
      const { repurposeId, organizationId } = job.data;
      const clipCount = Math.min(10, Math.max(0, job.data.clipCount ?? 4));
      if (!repurposeId || !organizationId) {
        throw new Error("repurpose job requires repurposeId and organizationId");
      }

      const project = await prisma.repurposeProject.findFirst({
        where: { id: repurposeId, organizationId },
      });
      if (!project) {
        throw new Error(`Repurpose project ${repurposeId} not found or not owned by org ${organizationId}`);
      }
      if (isRepurposeTerminal(project.status)) {
        console.log(`[repurpose] skipping ${repurposeId}: already ${project.status}`);
        return;
      }

      try {
        const source = await prisma.sourceVideo.findFirst({
          where: { id: project.sourceVideoId, organizationId },
        });
        if (!source) {
          return await fail(project.id, "SOURCE_VIDEO_MISSING", "The source video no longer exists.");
        }
        if (source.status !== "COMPLETED") {
          return await fail(project.id, "SOURCE_VIDEO_INCOMPLETE", `Expected a COMPLETED source video, found ${source.status}.`);
        }

        const parsedTranscript = TranscriptSchema.safeParse(source.transcript);
        if (!parsedTranscript.success) {
          return await fail(project.id, "TRANSCRIPT_INVALID", "The stored transcript is unreadable — re-ingest the video.");
        }
        const transcript = parsedTranscript.data;

        // ─── Stage 1: summary (persisted on the source — never redone) ────────
        let summary: RepurposeSummary;
        const storedSummary = summaryFromStored(source.summary);
        if (storedSummary) {
          summary = storedSummary;
        } else {
          if (!hasLLMProviderConfigured()) {
            return await fail(project.id, "LLM_NOT_CONFIGURED", "No LLM API key is set — summarization needs one.");
          }
          await prisma.sourceVideo.update({ where: { id: source.id }, data: { status: "PLANNING" } });
          const started = Date.now();
          try {
            const gateway = getLLMGateway();
            summary = await summarizeVideo({
              layers: {
                videoTitle: source.filename ?? source.sourceUrl ?? undefined,
                transcript,
              },
              generateStructuredOutput: gateway.generateStructuredOutput.bind(gateway),
            });
            recordUsage(organizationId, {
              feature: "repurpose-summary",
              step: "summarize",
              model: llmModelLabel(),
              grounded: false,
              ...lastStructuredUsage(gateway),
              durationMs: Date.now() - started,
              success: true,
            });
            await prisma.sourceVideo.update({
              where: { id: source.id },
              data: { summary: summary as unknown as Prisma.InputJsonValue },
            });
          } catch (error) {
            return await fail(project.id, "SUMMARY_FAILED", errorMessage(error));
          }
        }

        // ─── Stage 2: clip pack (LLM metadata + ffmpeg cuts) ──────────────────
        const existingClips = await prisma.videoClip.findMany({
          where: { sourceVideoId: source.id },
          orderBy: { createdAt: "asc" },
        });
        const packedClips = existingClips.filter((clip) => {
          const meta = (clip.meta ?? {}) as Record<string, unknown>;
          return meta.repurpose === true;
        });

        let pack: ClipPackItem[] = [];
        if (clipCount === 0) {
          pack = [];
        } else if (packedClips.length === 0) {
          if (!hasLLMProviderConfigured()) {
            return await fail(project.id, "LLM_NOT_CONFIGURED", "No LLM API key is set — clip-packing needs one.");
          }
          const started = Date.now();
          try {
            const gateway = getLLMGateway();
            const plan = await planClipPack({
              layers: {
                videoTitle: source.filename ?? source.sourceUrl ?? undefined,
                transcript,
                durationMs: source.durationMs ?? 0,
                clipCount,
              },
              generateStructuredOutput: gateway.generateStructuredOutput.bind(gateway),
            });
            recordUsage(organizationId, {
              feature: "repurpose-clip-pack",
              step: "pick",
              model: llmModelLabel(),
              grounded: false,
              ...lastStructuredUsage(gateway),
              durationMs: Date.now() - started,
              success: true,
            });
            const now = Date.now();
            const wanted = plan.clips.slice(0, Math.max(1, clipCount));
            await prisma.videoClip.createMany({
              data: wanted.map((item, i) => ({
                sourceVideoId: source.id,
                startMs: item.startMs,
                endMs: item.endMs,
                title: item.title,
                hook: item.hook,
                status: "PENDING",
                meta: {
                  repurpose: true,
                  repurposeId: project.id,
                  caption: item.caption,
                  description: item.description,
                  hashtags: item.hashtags,
                } as unknown as Prisma.InputJsonValue,
                // Deterministic cut order (createdAt is the only tiebreaker).
                createdAt: new Date(now + i),
              })),
            });
            pack = wanted;
          } catch (error) {
            return await fail(project.id, "CLIP_PACK_FAILED", errorMessage(error));
          }
        } else {
          pack = packedClips.map((clip) => {
            const meta = (clip.meta ?? {}) as Record<string, unknown>;
            return {
              index: 0,
              startMs: clip.startMs,
              endMs: clip.endMs,
              title: clip.title,
              hook: clip.hook,
              caption: String(meta.caption ?? clip.hook),
              description: String(meta.description ?? clip.title),
              hashtags: Array.isArray(meta.hashtags) ? (meta.hashtags as string[]) : [],
            };
          });
        }

        // ─── Stage 3: cut each packed clip (never re-cut a terminal one) ──────
        const clips = await prisma.videoClip.findMany({
          where: { sourceVideoId: source.id },
          orderBy: { createdAt: "asc" },
        });
        const toCut = clips.filter((clip) => {
          const meta = (clip.meta ?? {}) as Record<string, unknown>;
          return meta.repurpose === true && !isClipTerminal(clip.status);
        });
        if (toCut.length > 0) {
          if (!isCommandAvailable("ffmpeg")) {
            return await fail(project.id, "SOURCE_VIDEO_TOOL_MISSING", "ffmpeg is not installed — the worker needs it to cut clips.");
          }
          for (const clip of toCut) {
            await prisma.videoClip.update({
              where: { id: clip.id },
              data: { status: "CUTTING", error: null },
            });
            try {
              const cutPath = await cutClip({
                input: source.storagePath,
                output: path.join(mediaStorageDir(), organizationId, `repurpose-${clip.id}.mp4`),
                startMs: clip.startMs,
                endMs: clip.endMs,
              });
              const bytes = await readFile(cutPath);
              const { filePath, url } = await writeMediaFile(organizationId, clip.id, "mp4", bytes);
              const measure = await tryProbeDuration(cutPath);
              const asset = await prisma.mediaAsset.create({
                data: {
                  organizationId,
                  businessBrainId: source.businessBrainId,
                  kind: "VIDEO",
                  type: "INSTAGRAM_REEL",
                  status: "COMPLETED",
                  prompt: `Feature 18 repurpose clip of a ${Math.round((source.durationMs ?? 0) / 1000)}s source video — "${clip.title}". Transcript slice ${clip.startMs}-${clip.endMs}ms.`,
                  url,
                  filePath,
                  evidence: {
                    sourceVideoId: source.id,
                    repurposeId: project.id,
                    startMs: clip.startMs,
                    endMs: clip.endMs,
                    vertical: true,
                  } as unknown as Prisma.InputJsonValue,
                  meta: {
                    sourceVideoId: source.id,
                    repurposeId: project.id,
                    startMs: clip.startMs,
                    endMs: clip.endMs,
                    vertical: "9:16",
                    title: clip.title,
                    hook: clip.hook,
                    durationSeconds: measure,
                    actions: "repurpose-cut",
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
              return await fail(project.id, "CLIP_CUT_FAILED", `A clip cut failed: ${errorMessage(error)}`);
            }
          }
        }

        // ─── Stage 4: channel pack (existing factory engine, no strategy) ─────
        // Empty types = clips-only recipe (SHORTS_ONLY) — skip the batch.
        if (!project.batchId) {
          const sourceTopic = deriveSourceTopic(summary);
          const assetTypes = project.assetTypes as string[] | null;
          const types = Array.isArray(assetTypes) ? assetTypes.slice(0, 12) : [...DEFAULT_PACK_TYPES];
          if (types.length === 0) {
            console.log(`[repurpose] ${project.id} clips-only — skipping channel pack`);
          } else {

          const inputs = buildChannelPackInputs({
            summary,
            clips: pack,
            assetTypes: types,
            tone: project.tone,
          });

          if (!hasLLMProviderConfigured()) {
            return await fail(project.id, "LLM_NOT_CONFIGURED", "No LLM API key is set — the channel pack needs one.");
          }
          const started = Date.now();
          try {
            const gateway = getLLMGateway();
            const result = await runContentFactory({
              layers: inputs.layers,
              schemaContext: inputs.schemaContext,
              generateStructuredOutput: gateway.generateStructuredOutput.bind(gateway),
            });
            recordUsage(organizationId, {
              feature: "repurpose-channel-pack",
              step: "generate",
              model: llmModelLabel(),
              grounded: false,
              ...lastStructuredUsage(gateway),
              durationMs: Date.now() - started,
              success: true,
            });

            const evidence = {
              sourceVideoId: source.id,
              sourceTopic,
              tone: project.tone,
              types,
            } as unknown as Prisma.InputJsonValue;

            // Batch + assets in one transaction: a pack is never half-stored.
            const batchId = await prisma.$transaction(async (tx) => {
              const batch = await tx.contentBatch.create({
                data: {
                  organizationId,
                  businessBrainId: project.businessBrainId,
                  brief: inputs.brief,
                  tone: project.tone,
                  assetTypes: types as unknown as Prisma.InputJsonValue,
                  status: "DRAFT",
                  warnings: result.warnings as unknown as Prisma.InputJsonValue,
                  evidence: evidence as unknown as Prisma.InputJsonValue,
                },
                select: { id: true },
              });

              for (const asset of result.assets) {
                await tx.contentAsset.create({
                  data: {
                    organizationId,
                    businessBrainId: project.businessBrainId,
                    batchId: batch.id,
                    type: asset.type,
                    tone: asset.tone,
                    hook: asset.hook,
                    body: asset.body,
                    why: asset.why,
                    pillar: asset.pillar,
                    meta: withStructuredMeta(asset.type, asset.body, asset.meta) as unknown as Prisma.InputJsonValue,
                    status: "DRAFT",
                    evidence: evidence as unknown as Prisma.InputJsonValue,
                  },
                });
              }
              return batch.id;
            });

            await prisma.repurposeProject.update({
              where: { id: project.id },
              data: { batchId },
            });
          } catch (error) {
            return await fail(project.id, "CHANNEL_PACK_FAILED", errorMessage(error));
          }
          }
        }

        // ─── All stages done → COMPLETED ──────────────────────────────────────
        await prisma.repurposeProject.update({
          where: { id: project.id },
          data: { status: "COMPLETED", error: null },
        });

        // Fire automation trigger
        await onRepurposeCompleted({
          organizationId,
          businessBrainId: project.businessBrainId,
          repurposeId: project.id,
          clipCount: pack.length,
        }).catch((e) => console.warn("[repurpose] automation trigger failed:", e));

        console.log(`[repurpose] ${project.id} completed for org ${organizationId}`);
      } catch (error) {
        await prisma.repurposeProject
          .update({ where: { id: repurposeId }, data: { status: "FAILED", error: errorMessage(error) } })
          .catch(() => {});
        throw error;
      }
    },
    { connection, lockDuration: 900_000 },
  );

  return worker;
}

/** Default 5 explicit Feature 18 channel outputs. */
export const DEFAULT_PACK_TYPES = [
  "INSTAGRAM_CAROUSEL",
  "LINKEDIN_POST",
  "X_POST",
  "BLOG_POST",
  "NEWSLETTER",
];

// ─── Small helpers ───────────────────────────────────────────────────────────

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function fail(id: string, code: string, message: string): Promise<void> {
  await prisma.repurposeProject.update({
    where: { id },
    data: { status: "FAILED", error: `${code}: ${message}` },
  });
  console.warn(`[repurpose] ${id} failed (${code}): ${message}`);
}

/** Best-effort duration read for the clip meta. */
async function tryProbeDuration(filePath: string): Promise<number | null> {
  try {
    const durationMs = await probeDurationMs(filePath);
    return Math.round(durationMs / 1000);
  } catch {
    return null;
  }
}

// ─── Structured channel-pack meta (Omnichannel Multiplier) ───────────────────
// The factory validates meta as string-only, so structured extracts travel as
// JSON strings the UI parses first (slides/tweets/quotes), falling back to
// delimiter parsing of the body. Never placeholder content.

function withStructuredMeta(
  type: string,
  body: string,
  meta: ContentAssetCore["meta"],
): ContentAssetCore["meta"] {
  const base: ContentAssetCore["meta"] = { ...(meta ?? {}) };
  try {
    if (type === "INSTAGRAM_CAROUSEL") {
      const slides = splitSlides(body);
      if (slides.length > 0) {
        base.slidesJson = JSON.stringify(slides.slice(0, 10));
        base.slideCount = String(slides.length);
      }
    } else if (type === "X_THREAD" || type === "X_POST") {
      const tweets = splitTweets(body);
      if (tweets.length > 0) {
        base.tweetsJson = JSON.stringify(tweets.slice(0, 10));
        base.tweetCount = String(tweets.length);
      }
    } else if (type === "QUOTE_CARD") {
      const quotes = splitQuotes(body);
      if (quotes.length > 0) {
        base.quotesJson = JSON.stringify(quotes.slice(0, 6));
        base.quoteCount = String(quotes.length);
      }
    } else if (type === "LINKEDIN_ARTICLE" || type === "SEO_BLOG" || type === "BLOG_POST") {
      const headings = splitHeadings(body);
      if (headings.length > 0) {
        base.headingsJson = JSON.stringify(headings.slice(0, 12));
        base.wordCount = String(body.split(/\s+/).filter(Boolean).length);
      }
    } else if (type === "NEWSLETTER" || type === "EMAIL") {
      const subject = extractSubject(body);
      if (subject) base.subject = subject.slice(0, 120);
    }
  } catch {
    // best-effort only — the raw body is always the fallback
  }
  return base;
}

function splitBlocks(body: string): string[] {
  return body
    .split(/\n\s*---\s*\n|\n\s*\*\*\*\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);
}

function splitSlides(body: string): Array<{ headline: string; body: string }> {
  const blocks = splitBlocks(body);
  const slides: Array<{ headline: string; body: string }> = [];
  const headerRe = /^##\s*Slide\s*\d+\s*:?\s*(.+)$/im;
  // Whole-body "## Slide N" scan first (works with or without --- separators).
  const matches = [...body.matchAll(/^##\s*Slide\s*\d+\s*:?\s*(.+)$/gim)];
  if (matches.length > 0) {
    const indices = matches.map((m) => m.index ?? 0);
    for (let i = 0; i < matches.length; i++) {
      const start = body.indexOf("\n", indices[i]) + 1;
      const end = i + 1 < indices.length ? indices[i + 1] : body.length;
      slides.push({
        headline: (matches[i][1] ?? "").trim().slice(0, 120),
        body: body.slice(start, end).replace(/^---\s*$/gm, "").trim().slice(0, 400),
      });
    }
    return slides;
  }
  for (const block of blocks) {
    const m = block.match(headerRe);
    if (m) {
      slides.push({
        headline: m[1].trim().slice(0, 120),
        body: block.replace(headerRe, "").trim().slice(0, 400),
      });
    }
  }
  return slides;
}

function splitTweets(body: string): string[] {
  const blocks = splitBlocks(body);
  const tweets: string[] = [];
  const numRe = /^\s*(\d+)\s*\/\s*(\d+)\s+(.+)$/s;
  const push = (text: string) => {
    const clean = text.trim();
    if (clean.length >= 2) tweets.push(clean.slice(0, 280));
  };
  for (const block of blocks) {
    const m = block.match(numRe);
    push(m ? m[3] : block);
  }
  if (tweets.length === 0) {
    for (const para of body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)) push(para);
  }
  return tweets;
}

function splitQuotes(body: string): Array<{ text: string; attribution: string }> {
  const blocks = splitBlocks(body);
  const quotes: Array<{ text: string; attribution: string }> = [];
  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    const first = lines[0].replace(/^>\s*/, "");
    if (first.length < 2) continue;
    const attrLine = lines.slice(1).find((l) => /^—|^-|^–/.test(l)) ?? "";
    quotes.push({
      text: first.slice(0, 140),
      attribution: attrLine.replace(/^[—–-]\s*/, "").slice(0, 80),
    });
  }
  return quotes;
}

function splitHeadings(body: string): string[] {
  return [...body.matchAll(/^#{1,3}\s+(.+)$/gm)]
    .map((m) => (m[1] ?? "").trim())
    .filter(Boolean);
}

function extractSubject(body: string): string | null {
  const m = body.match(/^(?:subject(?: line)?|title)\s*:\s*(.+)$/im);
  return m ? m[1].trim() : null;
}

function llmModelLabel(): string {
  const provider = process.env.AI_PROVIDER?.trim();
  const providerModel = provider ? process.env[`${provider.toUpperCase()}_MODEL`] : undefined;
  return providerModel?.trim() || process.env.AI_MODEL?.trim() || "default";
}

function summaryFromStored(raw: unknown): RepurposeSummary | null {
  if (!raw || typeof raw !== "object") return null;
  try {
    const parsed = RepurposeSummarySchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}