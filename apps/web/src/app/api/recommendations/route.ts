import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { z } from "zod";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { generateRecommendationCards } from "@/features/agents/server/learning";

const _GenerateSchema = z.object({
  action: z.literal("generate").optional(),
});

// GET /api/recommendations — Feature 57: persisted recommendation cards.
// POST /api/recommendations — re-scan evidence and regenerate the OPEN cards.

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const status = req.nextUrl.searchParams.get("status");
  const recommendations = await prisma.recommendation.findMany({
    where: {
      organizationId,
      ...(status && ["OPEN", "DONE", "DISMISSED"].includes(status)
        ? { status: status as "OPEN" }
        : {}),
    },
    orderBy: [{ status: "asc" }, { priority: "desc" }, { createdAt: "desc" }],
    take: 100,
  });
  return NextResponse.json({ recommendations });
}

export async function POST(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();
  const result = await generateRecommendationCards(organizationId, brain.id);
  return NextResponse.json(result, { status: 201 });
}