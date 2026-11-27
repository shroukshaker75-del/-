import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@ai-marketing-os/db";
import { requireOrg, orgErrorResponse, OrgAccessError } from "@/server/tenancy/org";

// DELETE /api/settings/workspace — "Delete Workspace" (Danger Zone, gated).
// Body: { confirm: "<org slug>" } — must type the slug exactly. OWNER only:
// deleting the workspace ends every member's access, so ADMIN/MEMBER are
// refused with 403 even though they can read and edit everything else.
// Cascades via the schema's onDelete rules. After this the caller's org is
// gone, so the UI signs out / redirects to onboarding.

export const runtime = "nodejs";

const BodySchema = z.object({ confirm: z.string().min(1).max(80) });

export async function DELETE(req: NextRequest) {
  let organizationId: string;
  try {
    ({ organizationId } = await requireOrg(req, { minRole: "OWNER" }));
  } catch (error) {
    if (error instanceof OrgAccessError) return orgErrorResponse(error);
    throw error;
  }

  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = BodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed" }, { status: 400 });
  }

  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, slug: true },
  });
  if (!org) {
    return NextResponse.json({ error: "ORG_NOT_FOUND" }, { status: 404 });
  }
  if (parsed.data.confirm.trim() !== org.slug) {
    return NextResponse.json(
      { error: "CONFIRM_MISMATCH", message: "Type the workspace slug exactly to confirm." },
      { status: 400 },
    );
  }

  try {
    await prisma.organization.delete({ where: { id: organizationId } });
    return NextResponse.json({ deleted: true }, { status: 200 });
  } catch (error) {
    console.error("[settings/workspace] delete failed:", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "WORKSPACE_DELETE_FAILED" }, { status: 500 });
  }
}
