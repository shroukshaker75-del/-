import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";

// GET /api/media/video/reels — the org's finished reel cuts (all sources),
// newest first. Reels are MediaAsset rows (kind VIDEO, type INSTAGRAM_REEL)
// so the existing streaming + gallery logic already plays them.

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  try {
    const reels = await prisma.mediaAsset.findMany({
      where: { organizationId, kind: "VIDEO", type: "INSTAGRAM_REEL" },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        status: true,
        url: true,
        prompt: true,
        error: true,
        meta: true,
        createdAt: true,
        videoClips: {
          select: { id: true, title: true, hook: true },
        },
      },
    });

    return NextResponse.json({ reels }, { status: 200 });
  } catch (error) {
    console.error(
      "[media/video/reels] failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "REELS_LIST_FAILED" }, { status: 500 });
  }
}