import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { getLLMGateway, hasLLMProviderConfigured, meterGemini, type AiUsageSink, type MeterableGateway } from "@ai-marketing-os/ai";
import { TranscriptSchema, mediaStorageDir, writeMediaFile } from "@ai-marketing-os/domain";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { pickAutoScenes } from "@/features/short-video/server/auto-broll";
import { runFullEdit, searchBroll, type BrollOp } from "@/features/short-video/server/edit-engine";
import type { SubtitleStyle } from "@/features/short-video/server/video-postprocess";
import { probeVideoFile } from "@/features/short-video/server/video-postprocess";
import { decideEditRun } from "@/features/short-video/server/remotion/engine-router";

// POST /api/media/video/edit/run — run the full Edit Studio job in the
// background (long videos take minutes, so: PENDING row → 202 → poll).
// Body: {
//   sourceVideoId: string,          // the upload / YouTube ingest to edit
//   baseAssetId?: string,           // or chain: a previous EDITED_VIDEO version
//   keepRange?: { start, end },     // keep-only this part (seconds)
//   removeRange?: { start, end },   // XOR: cut this section out (seconds)
//   silence?: { enabled, preset? (aggressive|balanced|gentle),
//               noiseDb?, minDuration?, padding? },
//   brolls?: [{ query, downloadUrl, atSeconds, durationSeconds,
//               mode (insert|overlay), position?, size? }],   // stack as many as you like
//   captions?: { enabled, text?, style? },  // timed from transcript when present
//   caption?: string,               // post caption saved onto the version
// }
// Captions burn LAST from the re-timed transcript, so subtitles always match
// the final cut — structural ops first, burn second.

export const runtime = "nodejs";

const RangeSchema = z.object({
  start: z.number().min(0).max(86400),
  end: z.number().min(0).max(86400),
});

const StyleSchema = z.object({
  font: z.string().max(60).optional(),
  fill: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  highlight: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  stroke: z.number().min(0).max(8).optional(),
  animation: z.enum(["karaoke", "word-pop", "fade"]).optional(),
  position: z.enum(["lower-third", "center", "top"]).optional(),
});

const BrollSchema = z.object({
  query: z.string().trim().min(1).max(80),
  downloadUrl: z.string().url().max(2000),
  atSeconds: z.number().min(0).max(86400),
  durationSeconds: z.number().min(1).max(15),
  mode: z.enum(["insert", "overlay"]).default("insert"),
  position: z.enum(["bottom-right", "bottom-left", "top-right", "top-left"]).default("bottom-right"),
  size: z.number().min(0.15).max(0.45).default(0.28),
});

const BodySchema = z
  .object({
    sourceVideoId: z.string().min(1),
    baseAssetId: z.string().min(1).optional(),
    keepRange: RangeSchema.optional(),
    removeRange: RangeSchema.optional(),
    output: z
      .object({ format: z.enum(["vertical", "youtube"]).default("vertical") })
      .default({ format: "vertical" }),
    silence: z
      .object({
        enabled: z.boolean().default(true),
        preset: z.enum(["aggressive", "balanced", "gentle"]).optional(),
        noiseDb: z.number().min(-60).max(-20).optional(),
        minDuration: z.number().min(0.3).max(5).optional(),
        padding: z.number().min(0).max(1).optional(),
      })
      .default({ enabled: false }),
    brolls: z.array(BrollSchema).max(10).default([]),
    captions: z
      .object({
        enabled: z.boolean().default(false),
        text: z.string().max(4000).optional(),
        style: StyleSchema.default({}),
      })
      .default({ enabled: false }),
    caption: z.string().max(2200).optional(),
    music: z
      .object({
        enabled: z.boolean().default(false),
        /** music-<uuid> from POST /api/media/video/edit/music (resolved server-side). */
        musicId: z.string().trim().min(1).max(80).optional(),
        /** ...or a public library track URL (Wikimedia Commons, fetched at render). */
        musicUrl: z.string().url().max(2000).optional(),
        /** Display label: uploaded filename or library track title. */
        musicLabel: z.string().trim().max(120).optional(),
        /** Bed loudness: 0.05 (whisper) – 0.5 (loud). Speech stays in front. */
        volume: z.number().min(0.05).max(0.5).default(0.15),
      })
      .default({ enabled: false }),
    denoise: z
      .object({
        enabled: z.boolean().default(false),
        strength: z.enum(["light", "medium"]).default("medium"),
      })
      .default({ enabled: false }),
    autoBroll: z
      .object({
        enabled: z.boolean().default(false),
        /** How many scenes to plant (1–8). */
        count: z.number().int().min(1).max(8).default(5),
      })
      .default({ enabled: false }),
  })
  .refine((v) => !(v.keepRange && v.removeRange), {
    message: "Pick keepRange XOR removeRange, not both.",
  });

const SILENCE_DEFAULTS = {
  aggressive: { noiseDb: -35, minDuration: 0.5, padding: 0.1 },
  balanced: { noiseDb: -40, minDuration: 0.8, padding: 0.15 },
  gentle: { noiseDb: -45, minDuration: 1.2, padding: 0.25 },
} as const;

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = BodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const body = parsed.data;

  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();

  const source = await prisma.sourceVideo.findFirst({
    where: { id: body.sourceVideoId, organizationId },
    select: {
      id: true,
      kind: true,
      filename: true,
      sourceUrl: true,
      storagePath: true,
      businessBrainId: true,
      transcript: true,
    },
  });
  if (!source) {
    return NextResponse.json({ error: "SOURCE_NOT_FOUND" }, { status: 404 });
  }

  // Base input: the raw source file, or a previous version's file (chaining).
  let inputPath = source.storagePath;
  let transcriptRaw: unknown = source.transcript;
  if (body.baseAssetId) {
    const base = await prisma.mediaAsset.findFirst({
      where: { id: body.baseAssetId, organizationId, kind: "VIDEO" },
      select: { id: true, filePath: true, url: true, meta: true },
    });
    if (!base?.filePath) {
      return NextResponse.json(
        { error: "BASE_NOT_READY", message: "The base version has no finished file yet." },
        { status: 409 },
      );
    }
    inputPath = base.filePath;
    const meta = (base.meta ?? {}) as Record<string, unknown>;
    if (Array.isArray(meta.transcript)) transcriptRaw = meta.transcript;
  }

  const transcript = TranscriptSchema.safeParse(transcriptRaw);
  const transcriptSegments = transcript.success ? transcript.data : null;

  // Honest warnings ride the 202 response (displayed under Run): the weak
  // silence path and any skipped auto ingredient, instead of silent no-ops.
  const warnings: string[] = [];

  // Auto scenes (Q8): the AI watches the transcript and plants matching
  // stock overlays so a talking head never bores. Resolved here (LLM +
  // Pexels live in the route), applied as ordinary b-rolls below.
  let autoBrollCount = 0;
  const autoBrolls: BrollOp[] = [];
  if (body.autoBroll.enabled) {
    if (!transcriptSegments || transcriptSegments.length === 0) {
      warnings.push(
        "Auto scenes need a transcript — none yet. Scenes skipped; run again once transcription lands.",
      );
    } else if (!hasLLMProviderConfigured()) {
      warnings.push("Auto scenes need an AI key — scenes skipped.");
    } else {
      try {
        const probed = await probeVideoFile(inputPath).catch(() => null);
        const orientation = probed && probed.height > probed.width ? "portrait" : "landscape";
        const durationSeconds =
          probed?.durationSeconds ??
          Math.max(10, Math.max(...transcriptSegments.map((s) => s.endMs)) / 1000);
        const gateway = meterGemini(
          getLLMGateway({ provider: "groq" }) as MeterableGateway,
          createUsageSink(organizationId),
          { feature: "edit-studio/auto-broll", step: "pick" },
        );
        try {
          gateway.withFallback(getLLMGateway({ provider: "tokenrouter" }) as MeterableGateway);
        } catch {
          // Groq alone still serves.
        }
        gateway.useLite();
        const scenes = await pickAutoScenes(
          gateway.generateStructuredOutput.bind(gateway) as <T>(
            prompt: string,
            schema: unknown,
          ) => Promise<T>,
          transcriptSegments.map((s) => ({ startMs: s.startMs, endMs: s.endMs, text: s.text })),
          durationSeconds,
          body.autoBroll.count,
        );
        const found = await Promise.all(
          scenes.map(async (scene) => {
            try {
              const candidates = await searchBroll(scene.query, orientation);
              const first = candidates[0];
              if (!first?.downloadUrl) return null;
              const op: BrollOp = {
                query: scene.query,
                downloadUrl: first.downloadUrl,
                atSeconds: Math.min(scene.atSeconds, Math.max(1, durationSeconds - 2)),
                durationSeconds: 4,
                mode: "overlay",
                position: "bottom-right",
                size: 0.28,
              };
              return op;
            } catch {
              return null;
            }
          }),
        );
        for (const op of found) if (op) autoBrolls.push(op);
        autoBrollCount = autoBrolls.length;
        if (scenes.length > 0 && autoBrollCount === 0) {
          warnings.push("Stock search found nothing for the picked scenes — scenes skipped.");
        }
      } catch (error) {
        console.error("[media/video/edit/run] auto-broll failed:", errorMessage(error));
      }
    }
  }

  const preset = body.silence.preset ? SILENCE_DEFAULTS[body.silence.preset] : null;
  const silenceOpts = {
    enabled: body.silence.enabled,
    noiseDb: body.silence.noiseDb ?? preset?.noiseDb ?? -40,
    minDuration: body.silence.minDuration ?? preset?.minDuration ?? 0.8,
    padding: body.silence.padding ?? preset?.padding ?? 0.15,
  };
  const style: SubtitleStyle = {
    font: body.captions.style.font,
    fill: body.captions.style.fill,
    highlight: body.captions.style.highlight,
    stroke: body.captions.style.stroke,
    animation: body.captions.style.animation,
    position: body.captions.style.position,
  };
  const brolls: BrollOp[] = [
    ...body.brolls.map((b) => ({
      query: b.query,
      downloadUrl: b.downloadUrl,
      atSeconds: b.atSeconds,
      durationSeconds: b.durationSeconds,
      mode: b.mode,
      position: b.position,
      size: b.size,
    })),
    ...autoBrolls,
  ];

  // Music bed: the client only ever sends a music-<uuid> or a
  // Wikimedia-Commons library URL; files resolve inside the org's own
  // folder (whitelisted audio extensions), so no client-supplied path can
  // escape storage.
  let musicPath: string | undefined;
  const musicUrl = body.music.enabled ? body.music.musicUrl : undefined;
  if (body.music.enabled && body.music.musicId) {
    musicPath = await resolveMusicFile(organizationId, body.music.musicId);
    if (!musicPath && !musicUrl) {
      return NextResponse.json(
        { error: "MUSIC_NOT_FOUND", message: "The music track is missing — upload it again." },
        { status: 409 },
      );
    }
  }

  // Editing engine routing (before the 202 so fallback warnings ride along):
  // Remotion renders the keep/cut + captions subset; anything advanced
  // (silence, b-roll, music, denoise, youtube-pad) stays on ffmpeg.
  const remotionDecision = decideEditRun({
    silenceEnabled: silenceOpts.enabled,
    denoiseEnabled: body.denoise.enabled,
    musicEnabled: body.music.enabled,
    youtubeOutput: body.output.format === "youtube",
    hasBroll: brolls.length > 0,
    autoBrollEnabled: body.autoBroll.enabled,
  });
  for (const w of remotionDecision.warnings) warnings.push(w);

  const opsSummary = [
    body.keepRange ? `keep ${body.keepRange.start}-${body.keepRange.end}s` : null,
    body.removeRange ? `remove ${body.removeRange.start}-${body.removeRange.end}s` : null,
    silenceOpts.enabled ? "silence-cut" : null,
    ...brolls.map((b) => `${b.mode} b-roll "${b.query}" @${b.atSeconds}s`),
    ...(autoBrollCount > 0 ? [`auto scenes (${autoBrollCount})`] : []),
    body.captions.enabled ? "captions" : null,
    body.output.format === "youtube" ? "youtube 16:9" : null,
    musicPath || musicUrl ? "music bed" : null,
    body.denoise.enabled ? `noise-cleaned (${body.denoise.strength})` : null,
  ].filter(Boolean);

  // Honest warning: silence-cut without a transcript falls back to dB
  // detection, which misses pauses under room noise — the exact "nothing
  // happened" trap. Tell the caller instead of cutting nothing silently.
  if (silenceOpts.enabled && !transcriptSegments) {
    warnings.push(
      "No transcript yet — silence-cut used audio detection, which misses pauses under background noise. Wait for transcription, then run again for the full cut.",
    );
  }

  let assetId: string;
  try {
    const pending = await prisma.mediaAsset.create({
      data: {
        organizationId,
        businessBrainId: brain.id,
        kind: "VIDEO",
        type: "EDITED_VIDEO",
        status: "PENDING",
        prompt: `Edit Studio: ${opsSummary.join(" + ") || "no ops"} on "${source.filename ?? source.sourceUrl ?? source.id}".`,
        meta: {
          source: "edit-studio",
          actions: "edit-studio",
          editOf: source.id,
          baseAssetId: body.baseAssetId ?? null,
          ops: opsSummary,
        } as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
    assetId = pending.id;
  } catch (error) {
    console.error(
      "[media/video/edit/run] failed to create asset row:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "EDIT_PERSIST_FAILED" }, { status: 500 });
  }

  void (async () => {
    let workdir: string | null = null;
    try {
      // Remotion fast path (keep/cut + captions only). Any failure falls
      // through to the full ffmpeg edit below — never a hard failure.
      if (!remotionDecision.legacy) {
        try {
          await runRemotionLongform({
            organizationId,
            assetId,
            inputPath,
            sourceId: source.id,
            baseAssetId: body.baseAssetId ?? null,
            brainId: brain.id,
            keepRange: body.keepRange ?? null,
            removeRange: body.removeRange ?? null,
            transcriptSegments: transcriptSegments ?? [],
            captionsEnabled: body.captions.enabled,
            captionText: body.captions.text,
            style,
            postCaption: body.caption?.trim() || null,
          });
          return;
        } catch (error) {
          console.error(
            "[media/video/edit/run] remotion failed, falling back to ffmpeg:",
            error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200),
          );
        }
      }
      const result = await runFullEdit({
        inputPath,
        transcript: transcriptSegments,
        keepRange: body.keepRange ?? null,
        removeRange: body.removeRange ?? null,
        silence: silenceOpts,
        brolls,
        captions: { enabled: body.captions.enabled, text: body.captions.text, style },
        youtube: { enabled: body.output.format === "youtube" },
        music: { enabled: !!musicPath || !!musicUrl, musicPath, musicUrl, volume: body.music.volume },
        denoise: { enabled: body.denoise.enabled, strength: body.denoise.strength },
      });
      workdir = result.workdir;
      const buffer = await readFile(result.outPath);
      const stored = await writeMediaFile(organizationId, assetId, "mp4", buffer);
      await prisma.mediaAsset.update({
        where: { id: assetId },
        data: {
          status: "COMPLETED",
          url: stored.url,
          filePath: stored.filePath,
          meta: {
            source: "edit-studio",
            actions: "edit-studio",
            editOf: source.id,
            baseAssetId: body.baseAssetId ?? null,
            ops: opsSummary,
            renderer: "ffmpeg",
            inputDuration: result.inputDuration,
            outputDuration: result.outputDuration,
            silenceRemovedSeconds: result.silenceRemovedSeconds,
            silencesCut: result.silencesCut,
            captionsBurned: result.captionsBurned,
            captionSource: result.captionSource,
            brollsApplied: result.brollsApplied,
            transcript: result.transcript ?? [],
            caption: body.caption?.trim() || null,
            outputFormat: result.outputFormat,
            outputWidth: result.outputWidth,
            outputHeight: result.outputHeight,
            musicApplied: result.musicApplied,
            musicVolume: result.musicApplied ? body.music.volume : null,
            musicLabel: result.musicApplied ? body.music.musicLabel?.slice(0, 120) ?? null : null,
            silenceSource: result.silenceSource,
            denoiseApplied: result.denoiseApplied,
            contentType: "video/mp4",
          } as unknown as Prisma.InputJsonValue,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[media/video/edit/run] background edit failed:", message);
      await prisma.mediaAsset
        .update({ where: { id: assetId }, data: { status: "FAILED", error: message.slice(0, 500) } })
        .catch(() => undefined);
    } finally {
      if (workdir) await rm(workdir, { recursive: true, force: true }).catch(() => undefined);
    }
  })();

  return NextResponse.json({ assetId, status: "PENDING", ops: opsSummary, warnings }, { status: 202 });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "Unknown error");
}

/**
 * Remotion fast path for the keep/cut + captions subset (see decideEditRun).
 * Staging + render throw on any problem — the caller falls back to
 * runFullEdit, so this never hard-fails a job.
 */
async function runRemotionLongform(args: {
  organizationId: string;
  assetId: string;
  inputPath: string;
  sourceId: string;
  baseAssetId: string | null;
  brainId: string;
  keepRange: { start: number; end: number } | null;
  removeRange: { start: number; end: number } | null;
  transcriptSegments: { startMs: number; endMs: number; text: string }[];
  captionsEnabled: boolean;
  captionText?: string;
  style: SubtitleStyle;
  postCaption: string | null;
}): Promise<void> {
  const { renderLongformKeep } = await import("@/features/short-video/server/remotion/edit-render");
  const probed = await probeVideoFile(args.inputPath).catch(() => null);
  const sourceSeconds = probed?.durationSeconds ?? 0;
  if (!(sourceSeconds > 0)) throw new Error("Could not measure the source length.");
  let keepMs: { startMs: number; endMs: number }[];
  if (args.keepRange) {
    if (args.keepRange.end <= args.keepRange.start || args.keepRange.start >= sourceSeconds) {
      throw new Error("Keep range sits outside the source.");
    }
    keepMs = [
      {
        startMs: Math.max(0, args.keepRange.start) * 1000,
        endMs: Math.min(sourceSeconds, args.keepRange.end) * 1000,
      },
    ];
  } else if (args.removeRange) {
    keepMs = [];
    if (args.removeRange.start > 0) {
      keepMs.push({ startMs: 0, endMs: Math.min(sourceSeconds, args.removeRange.start) * 1000 });
    }
    if (args.removeRange.end < sourceSeconds) {
      keepMs.push({ startMs: Math.max(0, args.removeRange.end) * 1000, endMs: sourceSeconds * 1000 });
    }
    if (keepMs.length === 0) throw new Error("Remove range covers the whole source.");
  } else {
    keepMs = [{ startMs: 0, endMs: sourceSeconds * 1000 }];
  }
  const base = await readFile(args.inputPath);
  const out = await renderLongformKeep({
    base,
    keepMs,
    transcript: args.transcriptSegments,
    fallbackText: args.captionText,
    captionStyle: { ...args.style },
    captionsEnabled: args.captionsEnabled,
  });
  const stored = await writeMediaFile(args.organizationId, args.assetId, "mp4", out.buffer);
  await prisma.mediaAsset.update({
    where: { id: args.assetId },
    data: {
      status: "COMPLETED",
      url: stored.url,
      filePath: stored.filePath,
      meta: {
        source: "edit-studio",
        actions: "edit-studio",
        editOf: args.sourceId,
        baseAssetId: args.baseAssetId,
        ops: [
          args.keepRange ? `keep ${args.keepRange.start}-${args.keepRange.end}s` : null,
          args.removeRange ? `remove ${args.removeRange.start}-${args.removeRange.end}s` : null,
          args.captionsEnabled ? "captions" : null,
        ].filter(Boolean),
        renderer: "remotion",
        inputDuration: sourceSeconds,
        outputDuration: out.durationSeconds,
        silenceRemovedSeconds: 0,
        silencesCut: 0,
        captionsBurned: out.captionsBurned,
        captionSource: out.captionSource,
        brollsApplied: 0,
        transcript: args.transcriptSegments ?? [],
        caption: args.postCaption,
        outputFormat: "landscape",
        outputWidth: 1920,
        outputHeight: 1080,
        musicApplied: false,
        musicVolume: null,
        musicLabel: null,
        silenceSource: "none",
        denoiseApplied: false,
        contentType: "video/mp4",
      } as unknown as Prisma.InputJsonValue,
    },
  });
}

/** Prisma-backed metering sink (same contract as the web gateway helper). */
function createUsageSink(organizationId: string): AiUsageSink {
  return {
    record(entry) {
      void prisma.aiUsage
        .create({
          data: {
            organizationId,
            feature: entry.feature,
            step: entry.step ?? null,
            model: entry.model,
            grounded: entry.grounded,
            cached: entry.cached,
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
    },
  };
}

/** Allowed music upload extensions (mirrors POST /api/media/video/edit/music). */
const MUSIC_EXTENSIONS = new Set(["mp3", "wav", "m4a", "aac", "ogg", "flac"]);

/**
 * Resolve a music-<uuid> back to its file inside the org's folder. Rejects
 * anything that is not exactly one of our music ids, so a crafted musicId
 * can never point at another file.
 */
async function resolveMusicFile(organizationId: string, musicId: string): Promise<string | undefined> {
  if (!/^music-[0-9a-f-]{1,64}$/i.test(musicId)) return undefined;
  let entries: string[];
  try {
    entries = await readdir(join(mediaStorageDir(), organizationId));
  } catch {
    return undefined;
  }
  const match = entries.find((name) => {
    if (!name.startsWith(`${musicId}.`)) return false;
    const ext = name.slice(musicId.length + 1).toLowerCase();
    return MUSIC_EXTENSIONS.has(ext);
  });
  return match ? join(mediaStorageDir(), organizationId, match) : undefined;
}
