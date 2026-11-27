import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";

// GET /api/workflows/runs — recent runs across the workspace (management feed).

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const runs = await prisma.workflowRun.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
    take: 15,
    include: {
      workflow: { select: { id: true, name: true } },
      steps: { select: { id: true, stepId: true, capabilityId: true, status: true, error: true } },
    },
  });
  return NextResponse.json({ runs }, { status: 200 });
}
