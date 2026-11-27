import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { unlink } from "node:fs/promises";

// DELETE /api/media/upload/:id — remove an uploaded product photo
// (org-scoped row + its file on disk). Generated assets keep their own
// files, so already-rendered images are unaffected by removing the source.

export const runtime = "nodejs";

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;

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
    const row = await prisma.productImage.findFirst({
      where: { id, organizationId },
      select: { id: true, filePath: true },
    });
    if (!row) {
      return NextResponse.json({ error: "IMAGE_NOT_FOUND" }, { status: 404 });
    }

    await prisma.productImage.delete({ where: { id: row.id } });
    await unlink(row.filePath).catch(() => {
      // The file may already be missing from disk — the row is gone regardless.
    });
    return NextResponse.json({ deleted: row.id }, { status: 200 });
  } catch (error) {
    console.error(
      "[media/upload/:id] delete failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "IMAGE_DELETE_FAILED" }, { status: 500 });
  }
}
