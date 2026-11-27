import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";

// GET /api/media/video/repurpose/[id] — poll one repurpose run.
// Returns the project + source (summary/transcript) + clips (with per-clip
// metadata + the cut reel) + the channel-pack batch + its assets.

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  const { id } = await params;

  try {
    const project = await prisma.repurposeProject.findFirst({
      where: { id, organizationId },
      include: {
        sourceVideo: {
          select: {
            id: true,
            kind: true,
            filename: true,
            sourceUrl: true,
            durationMs: true,
            transcript: true,
            summary: true,
            status: true,
            error: true,
          },
        },
      },
    });

    if (!project) {
      return NextResponse.json(
        { error: "REPURPOSE_NOT_FOUND", message: "Repurpose project not found for this organization" },
        { status: 404 },
      );
    }

    const contentBatch = project.batchId
      ? await prisma.contentBatch.findFirst({
          where: { id: project.batchId, organizationId },
          include: {
            assets: {
              orderBy: { createdAt: "asc" },
              select: {
                id: true,
                type: true,
                hook: true,
                body: true,
                pillar: true,
                status: true,
                meta: true,
                createdAt: true,
              },
            },
          },
        })
      : null;

    const clips = await prisma.videoClip.findMany({
      where: { sourceVideoId: project.sourceVideo.id },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        startMs: true,
        endMs: true,
        title: true,
        hook: true,
        status: true,
        error: true,
        meta: true,
        createdAt: true,
        mediaAsset: {
          select: { id: true, url: true, status: true, error: true },
        },
      },
    });

    return NextResponse.json({ project: { ...project, contentBatch }, clips }, { status: 200 });
  } catch (error) {
    console.error(
      "[media/video/repurpose] poll failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "REPURPOSE_POLL_FAILED" }, { status: 500 });
  }
}