import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";

// GET /api/media/video/pipeline/:id — one pipeline project with its variants,
// scripts (content assets) and rendered video assets (newest first).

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
    const project = await prisma.videoProject.findFirst({
      where: { id, organizationId },
      select: {
        id: true,
        name: true,
        brief: true,
        format: true,
        videoType: true,
        status: true,
        error: true,
        warnings: true,
        createdAt: true,
        variants: {
          orderBy: { key: "asc" },
          select: {
            id: true,
            key: true,
            hookType: true,
            hook: true,
            scriptBody: true,
            status: true,
            error: true,
            meta: true,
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

    if (!project) {
      return NextResponse.json({ error: "PROJECT_NOT_FOUND" }, { status: 404 });
    }

    return NextResponse.json({ project }, { status: 200 });
  } catch (error) {
    console.error(
      "[media/video/pipeline/:id] failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "PROJECT_FETCH_FAILED" }, { status: 500 });
  }
}