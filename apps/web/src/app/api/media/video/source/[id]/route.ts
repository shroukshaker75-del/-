import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";

// GET /api/media/video/source/:id — one source video with its transcript
// (segments) and each reel clip + its cut media asset.

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  try {
    const source = await prisma.sourceVideo.findFirst({
      where: { id, organizationId },
      select: {
        id: true,
        kind: true,
        filename: true,
        sourceUrl: true,
        durationMs: true,
        transcript: true,
        status: true,
        error: true,
        createdAt: true,
        clips: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            startMs: true,
            endMs: true,
            title: true,
            hook: true,
            status: true,
            error: true,
            mediaAsset: {
              select: {
                id: true,
                status: true,
                url: true,
                error: true,
                meta: true,
              },
            },
          },
        },
      },
    });

    if (!source) {
      return NextResponse.json({ error: "SOURCE_NOT_FOUND" }, { status: 404 });
    }

    return NextResponse.json({ source }, { status: 200 });
  } catch (error) {
    console.error(
      "[media/video/source/:id] failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "SOURCE_FETCH_FAILED" }, { status: 500 });
  }
}