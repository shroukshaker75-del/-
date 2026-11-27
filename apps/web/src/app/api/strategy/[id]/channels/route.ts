import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";

// GET /api/strategy/:id/channels — Channel Strategy slice (Module 2)
// Returns the AI-scored platform recommendations stored on the strategy.

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const strategy = await prisma.marketingStrategy.findFirst({
    where: { id, organizationId },
    select: { id: true, status: true, channels: true },
  });
  if (!strategy) {
    return NextResponse.json({ error: "Strategy not found" }, { status: 404 });
  }
  return NextResponse.json({ strategyId: strategy.id, status: strategy.status, channels: strategy.channels }, { status: 200 });
}
