import { getCurrentUser } from "@/server/auth/session";
import { NextRequest, NextResponse } from "next/server";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { deleteComment } from "@/features/approvals/server/service";

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const human = await getCurrentUser();
  if (!human) return NextResponse.json({ error: "AUTH_REQUIRED" }, { status: 401 });
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const { id } = await params;
  const [comment, member] = await Promise.all([
    prisma.comment.findFirst({ where: { id, organizationId } }),
    prisma.userOrganization.findUnique({ where: { userId_organizationId: { userId: human.id, organizationId } } }),
  ]);
  if (!member || !comment || (member.role === "MEMBER" && comment.authorId !== human.id)) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  try {
    const result = await deleteComment(organizationId, id);
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Comment not found" },
      { status: 404 },
    );
  }
}
import { prisma } from "@ai-marketing-os/db";
