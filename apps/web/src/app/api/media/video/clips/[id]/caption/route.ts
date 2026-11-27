import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma, Prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { generateReelsCaption } from "@/features/short-video/server/reels-caption";

// POST /api/media/video/clips/:id/caption — Gemini smart caption for one clip.
// Body: { tone?: string, platforms?: string[] }
// Grounded on the clip's title/hook + transcript slice + source summary.
// Persists to VideoClip.meta {caption, hashtags} and returns them.
// When GEMINI_API_KEY is missing, returns a deterministic template with
// fallback:true (200, never a fake "AI" success).

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  let body: { tone?: string; platforms?: string[] } = {};
  try {
    body = (await readJson(req)) as typeof body;
  } catch {
    body = {};
  }

  try {
    const clip = await prisma.videoClip.findFirst({
      where: { id, sourceVideo: { organizationId } },
      select: {
        id: true,
        title: true,
        hook: true,
        meta: true,
        startMs: true,
        endMs: true,
        sourceVideo: {
          select: { transcript: true, summary: true },
        },
      },
    });
    if (!clip) {
      return NextResponse.json({ error: "CLIP_NOT_FOUND" }, { status: 404 });
    }

    // Transcript slice overlapping the clip window (best-effort).
    let transcriptSlice: string | null = null;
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
        const text = overlapping
          .map((s) => s.text ?? "")
          .join(" ")
          .trim();
        if (text) transcriptSlice = text.slice(0, 1500);
      }
    } catch {
      transcriptSlice = null;
    }

    const summary = (clip.sourceVideo.summary ?? {}) as {
      topic?: string;
      keywords?: string[];
    };

    const result = await generateReelsCaption(organizationId, {
      title: clip.title,
      hook: clip.hook,
      transcriptSlice,
      sourceTopic: typeof summary.topic === "string" ? summary.topic : null,
      sourceKeywords: Array.isArray(summary.keywords)
        ? summary.keywords.filter((k): k is string => typeof k === "string")
        : [],
      tone: typeof body.tone === "string" ? body.tone : undefined,
      platforms: Array.isArray(body.platforms) ? body.platforms : undefined,
    });

    const prevMeta =
      clip.meta && typeof clip.meta === "object" && !Array.isArray(clip.meta)
        ? (clip.meta as Record<string, unknown>)
        : {};
    await prisma.videoClip.update({
      where: { id: clip.id },
      data: {
        meta: {
          ...prevMeta,
          caption: result.caption,
          hashtags: result.hashtags,
          captionFallback: result.fallback,
          captionedAt: new Date().toISOString(),
        } as unknown as Prisma.InputJsonValue,
      },
    });

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    console.error(
      "[media/video/clips/caption] failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "CAPTION_FAILED" }, { status: 500 });
  }
}
