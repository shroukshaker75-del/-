import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { unlink } from "node:fs/promises";

// GET /api/media/video/:id — poll one video asset (org-scoped)
//
// Returns the row's lifecycle fields the Video Studio polls on: status, url,
// error and meta (format + duration). 404 for unknown ids and cross-tenant
// access (the org-scoped where clause IS the tenancy check).

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      {
        error:
          "Organization required (x-organization-id header or organizationId in body)",
      },
      { status: 403 },
    );
  }

  const asset = await prisma.mediaAsset.findFirst({
    where: { id, organizationId, kind: "VIDEO" },
    select: {
      id: true,
      status: true,
      url: true,
      error: true,
      meta: true,
      type: true,
      createdAt: true,
    },
  });

  if (!asset) {
    return NextResponse.json(
      { error: "Video asset not found" },
      { status: 404 },
    );
  }

  const meta = (asset.meta ?? {}) as Record<string, unknown>;
  const format = typeof meta.format === "string" ? meta.format : null;

  return NextResponse.json({ asset: { ...asset, format } }, { status: 200 });
}

// DELETE /api/media/video/:id — remove a saved library video (org-scoped).
// Deletes the MediaAsset row and tries to remove its stored file on disk
// (best-effort — the file may already be gone). PENDING rows are still
// deletable; an in-flight render just fails to find the row when it settles.

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      {
        error:
          "Organization required (x-organization-id header or organizationId in body)",
      },
      { status: 403 },
    );
  }

  try {
    const asset = await prisma.mediaAsset.findFirst({
      where: { id, organizationId, kind: "VIDEO" },
      select: { id: true, filePath: true },
    });
    if (!asset) {
      return NextResponse.json({ error: "VIDEO_NOT_FOUND" }, { status: 404 });
    }

    await prisma.mediaAsset.delete({ where: { id: asset.id } });
    if (asset.filePath) {
      await unlink(asset.filePath).catch(() => {
        // The file may already be missing from disk — the row is gone regardless.
      });
    }
    return NextResponse.json({ deleted: asset.id }, { status: 200 });
  } catch (error) {
    console.error(
      "[media/video/:id] delete failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "VIDEO_DELETE_FAILED" }, { status: 500 });
  }
}
