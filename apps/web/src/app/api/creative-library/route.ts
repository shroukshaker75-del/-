import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";

// GET /api/creative-library — the org's unified asset library (real data).
// Returns MediaAsset rows (IMAGE + VIDEO, newest 60) plus honest aggregate
// stats computed from the same query. No mocked counts, sizes, or providers.

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  try {
    const [assets, total, videos, images, reelsReady, completed, pending] = await Promise.all([
      prisma.mediaAsset.findMany({
        where: { organizationId },
        orderBy: { createdAt: "desc" },
        take: 60,
        select: {
          id: true,
          kind: true,
          type: true,
          status: true,
          prompt: true,
          url: true,
          error: true,
          meta: true,
          createdAt: true,
        },
      }),
      prisma.mediaAsset.count({ where: { organizationId } }),
      prisma.mediaAsset.count({ where: { organizationId, kind: "VIDEO" } }),
      prisma.mediaAsset.count({ where: { organizationId, kind: "IMAGE" } }),
      prisma.mediaAsset.count({
        where: { organizationId, kind: "VIDEO", type: "INSTAGRAM_REEL", status: "COMPLETED" },
      }),
      prisma.mediaAsset.count({ where: { organizationId, status: "COMPLETED" } }),
      prisma.mediaAsset.count({ where: { organizationId, status: "PENDING" } }),
    ]);

    return NextResponse.json(
      {
        assets,
        stats: { total, videos, images, reelsReady, completed, pending },
      },
      { status: 200 },
    );
  } catch (error) {
    console.error(
      "[creative-library] list failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "LIBRARY_LIST_FAILED" }, { status: 500 });
  }
}
