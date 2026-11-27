import { NextRequest, NextResponse } from "next/server";
import { resolveOrganizationId } from "@/lib/org";
import { deleteComment } from "@/lib/approval-features";

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const { id } = await params;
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