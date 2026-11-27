import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { prisma, Prisma } from "@ai-marketing-os/db";
import { writeMediaFile } from "@ai-marketing-os/domain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { burnBottomCaptions, type SubtitleStyle } from "@/features/short-video/server/video-postprocess";
import { burnCaptionsWithPythonEngine, hasPythonTranscriptionEngine, styleKeyForSource } from "@/features/short-video/server/transcription-engine";
import { decideRestyle } from "@/features/short-video/server/remotion/engine-router";

// POST /api/media/video/clips/:id/restyle — re-burn styled kinetic subtitles
// onto a COMPLETED reel cut (first option: real re-render, wired to the page's
// Subtitle Styler). Body: { text?: string, style: {font, fill, highlight,
// stroke, animation, position} }. Reads the existing cut from disk, burns the
// styled ASS subtitles with ffmpeg, stores a new MediaAsset version, and
// points the clip at it. Never fakes success: 503 when ffmpeg is missing,
// 404 when the clip/asset is not ready.

const StyleSchema = z.object({
  font: z.string().max(60).optional(),
  fill: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  highlight: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  stroke: z.number().min(0).max(8).optional(),
  animation: z.enum(["karaoke", "word-pop", "fade"]).optional(),
  position: z.enum(["lower-third", "center", "top"]).optional(),
});

const BodySchema = z.object({
  text: z.string().max(2000).optional(),
  style: StyleSchema.default({}),
});

export const runtime = "nodejs";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = BodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const clip = await prisma.videoClip.findFirst({
      where: { id, sourceVideo: { organizationId } },
      select: {
        id: true,
        title: true,
        hook: true,
        status: true,
        startMs: true,
        endMs: true,
        meta: true,
        sourceVideo: {
          select: {
            organizationId: true,
            businessBrainId: true,
            transcript: true,
            kind: true,
            durationMs: true,
          },
        },
        mediaAsset: {
          select: { id: true, filePath: true, url: true, status: true, meta: true },
        },
      },
    });
    if (!clip) {
      return NextResponse.json({ error: "CLIP_NOT_FOUND" }, { status: 404 });
    }
    if (clip.status !== "COMPLETED" || !clip.mediaAsset?.filePath) {
      return NextResponse.json(
        { error: "CLIP_NOT_READY", message: "The reel cut is not finished yet — restyle unlocks after COMPLETED." },
        { status: 409 },
      );
    }

    // Resolve caption text: explicit body text > transcript slice > hook.
    let text = parsed.data.text?.trim() || "";
    if (!text) {
      try {
        const segments = (clip.sourceVideo.transcript ?? []) as {
          startMs?: number;
          endMs?: number;
          text?: string;
        }[];
        if (Array.isArray(segments)) {
          const overlapping = segments.filter(
            (s) =>
              typeof s.startMs === "number" &&
              typeof s.endMs === "number" &&
              s.endMs >= clip.startMs &&
              s.startMs <= clip.endMs,
          );
          const joined = overlapping
            .map((s) => s.text ?? "")
            .join(" ")
            .trim();
          if (joined) text = joined.slice(0, 1500);
        }
      } catch {
        // fall through to hook
      }
    }
    if (!text) text = clip.hook || clip.title;

    let input: Buffer;
    try {
      input = await readFile(clip.mediaAsset.filePath);
    } catch {
      return NextResponse.json({ error: "SOURCE_FILE_MISSING" }, { status: 410 });
    }

    const style: SubtitleStyle = {
      font: parsed.data.style.font,
      fill: parsed.data.style.fill,
      highlight: parsed.data.style.highlight,
      stroke: parsed.data.style.stroke,
      animation: parsed.data.style.animation,
      position: parsed.data.style.position,
    };

    // Editing engine: Remotion caption render first (React caption layer, no
    // libass needed), legacy ASS/python burn on any failure.
    let burned: Buffer | null = null;
    let renderer: "remotion" | "ffmpeg" | "python" = "ffmpeg";
    if (!decideRestyle().legacy) {
      try {
        const { renderRestyle } = await import("@/features/short-video/server/remotion/edit-render");
        const out = await renderRestyle(input, { text, style });
        burned = out.buffer;
        renderer = "remotion";
      } catch (error) {
        console.error(
          "[media/video/clips/restyle] remotion failed, falling back to ffmpeg:",
          error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200),
        );
      }
    }
    if (burned === null) {
      try {
        if (await hasPythonTranscriptionEngine()) {
          burned = await burnCaptionsWithPythonEngine(
            clip.mediaAsset.filePath,
            text,
            style,
            styleKeyForSource(clip.sourceVideo.kind, clip.sourceVideo.durationMs),
          );
          renderer = "python";
        } else {
          burned = (await burnBottomCaptions(input, text, style)).buffer;
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return NextResponse.json(
          {
            error: "RESTYLE_FAILED",
            message:
              /ffmpeg|ENOENT|ass|transcription-engine/i.test(message)
                ? "ffmpeg with libass is required for subtitle burn-in."
                : message.slice(0, 300),
          },
          { status: 503 },
        );
      }
    }

    const { filePath, url } = await writeMediaFile(organizationId, `${clip.id}-styled`, "mp4", burned);
    const prevMeta =
      clip.mediaAsset.meta && typeof clip.mediaAsset.meta === "object" && !Array.isArray(clip.mediaAsset.meta)
        ? (clip.mediaAsset.meta as Record<string, unknown>)
        : {};
    const asset = await prisma.mediaAsset.create({
      data: {
        organizationId,
        businessBrainId: clip.sourceVideo.businessBrainId,
        kind: "VIDEO",
        type: "INSTAGRAM_REEL",
        status: "COMPLETED",
        prompt: `Styled restyle of reel cut "${clip.title}" with ${style.animation ?? "karaoke"} subtitles.`,
        url,
        filePath,
        meta: {
          ...prevMeta,
          restyledFrom: clip.mediaAsset.id,
          subtitleStyle: style,
          actions: "reel-restyle",
          renderer,
        } as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });

    const prevClipMeta =
      clip.meta && typeof clip.meta === "object" && !Array.isArray(clip.meta)
        ? (clip.meta as Record<string, unknown>)
        : {};
    await prisma.videoClip.update({
      where: { id: clip.id },
      data: {
        mediaAssetId: asset.id,
        filePath,
        meta: {
          ...prevClipMeta,
          subtitleStyle: style,
          restyledAssetId: asset.id,
          restyledAt: new Date().toISOString(),
        } as unknown as Prisma.InputJsonValue,
      },
    });

    return NextResponse.json({ assetId: asset.id, url, style, renderer }, { status: 200 });
  } catch (error) {
    console.error(
      "[media/video/clips/restyle] failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "RESTYLE_FAILED" }, { status: 500 });
  }
}
