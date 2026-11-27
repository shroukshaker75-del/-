import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { tierForRecommendation, workflowForTier } from "@ai-marketing-os/domain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { resolveCallerRole } from "@/features/strategy/server/plan-workflow";

// POST /api/recommendations/:id/approve — create an ApprovalRequest from a
// recommendation (reuse of the F60 approval system). Draft tier + OWNER/ADMIN
// self-approves immediately; everything else goes to MANAGER_REVIEW.

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const rec = await prisma.recommendation.findFirst({ where: { id, organizationId } });
  if (!rec) {
    return NextResponse.json({ error: "Recommendation not found" }, { status: 404 });
  }
  if (rec.status !== "OPEN") {
    return NextResponse.json({ error: "not_approvable", state: rec.status }, { status: 409 });
  }

  const role = await resolveCallerRole(req, organizationId);
  const tier = tierForRecommendation({ category: rec.category, action: rec.action, title: rec.title, tier: rec.tier });
  const selfApprovable =
    tier === "draft" && (role === "OWNER" || role === "ADMIN");

  const result = await prisma.$transaction(async (tx) => {
    const approval = await tx.approvalRequest.create({
      data: {
        organizationId,
        businessBrainId: rec.businessBrainId,
        entityType: "recommendation",
        entityId: rec.id,
        title: rec.title,
        snapshot: { detail: rec.detail, tier, category: rec.category } as unknown as import("@ai-marketing-os/db").Prisma.InputJsonValue,
        workflow: workflowForTier(tier),
        stage: selfApprovable ? "APPROVED" : "MANAGER_REVIEW",
        note: selfApprovable ? `Self-approved by ${role} (draft tier)` : `Requires review (${tier} tier)`,
        submittedAt: new Date(),
        ...(selfApprovable ? { approvedAt: new Date(), managerApproved: true } : {}),
      },
      select: { id: true, stage: true },
    });
    const updated = await tx.recommendation.update({
      where: { id: rec.id },
      data: { status: selfApprovable ? "DONE" : "ACKNOWLEDGED" },
      select: { id: true, status: true },
    });
    return { approval, updated };
  });

  return NextResponse.json(
    {
      approvalId: result.approval.id,
      approvalStage: result.approval.stage,
      recommendationId: result.updated.id,
      state: result.updated.status,
      tier,
      requiredWorkflow: workflowForTier(tier),
    },
    { status: 200 },
  );
}
