import { NextRequest, NextResponse } from "next/server";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { evolveStrategyFromEvidence } from "@/features/agents/server/learning";

// POST /api/strategy/[id]/evolve — Feature 55: mint a new DRAFT strategy version
// by evolving the current one against learnings, memory and revenue/spend stats.

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const { id } = await params;
  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();

  let result;
  try {
    result = await evolveStrategyFromEvidence(organizationId, brain.id, id);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Evolve failed" },
      { status: 404 },
    );
  }
  return NextResponse.json(result, { status: 201 });
}