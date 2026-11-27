import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";

// GET /api/strategy/:id/budget — Budget Planner slice (Module 2)
// Returns the AI spend allocation (organic / testing / paid) stored on the strategy.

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
    select: { id: true, status: true, budget: true, kpis: true },
  });
  if (!strategy) {
    return NextResponse.json({ error: "Strategy not found" }, { status: 404 });
  }
  return NextResponse.json(
    { strategyId: strategy.id, status: strategy.status, budget: strategy.budget, kpis: strategy.kpis },
    { status: 200 },
  );
}
