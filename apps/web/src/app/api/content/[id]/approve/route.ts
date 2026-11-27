import { getCurrentUser } from "@/server/auth/session";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { findIntegrityViolations } from "@/features/business-brain/server/brand-voice";
import { logActivity } from "@/features/approvals/server/service";

// POST /api/content/:id/approve — approve a content asset
//
// Approval semantics (calendar pattern, minus supersession): APPROVED assets
// coexist — approval just marks the asset canonical for publishing; it never
// supersedes anything. 1. Only a DRAFT or IN_REVIEW asset can be approved
// (Feature 20: AI review flips DRAFT → IN_REVIEW before human approval). 2. The
// optimistic lock in the WHERE closes the race where two concurrent approvals
// both succeed: exactly one updateMany flips the status, the loser sees
// count === 0 and gets a 409.

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!await getCurrentUser()) return NextResponse.json({ error: "HUMAN_APPROVAL_REQUIRED" }, { status: 401 });
  const { id } = await params;

  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  const draft = await prisma.contentAsset.findFirst({
    where: { id, organizationId },
    select: { id: true, status: true, hook: true, body: true },
  });

  if (!draft) {
    return NextResponse.json({ error: "Asset not found" }, { status: 404 });
  }
  if (draft.status !== "DRAFT" && draft.status !== "IN_REVIEW") {
    return NextResponse.json(
      { error: "Only a DRAFT or IN_REVIEW asset can be approved" },
      { status: 409 },
    );
  }

  // Brand integrity gate (Settings → Brand Voice): when the workspace enabled
  // safeguards, copy advertising a discount deeper than 20% cannot be approved
  // until a human edits it. Fails open when the preference is unreadable.
  const blocked = await findIntegrityViolations(organizationId, [
    { id: draft.id, text: `${draft.hook}\n${draft.body}` },
  ]);
  if (blocked.length > 0) {
    return NextResponse.json(
      {
        error: "BRAND_INTEGRITY_BLOCKED",
        message:
          "Blocked by Brand Integrity safeguards: this copy advertises a discount over 20%. Edit the asset to a smaller offer, or turn the safeguard off in Settings.",
        violations: blocked[0].violations,
      },
      { status: 409 },
    );
  }

  // Conditional approve in one transaction. The optimistic lock (status) means
  // exactly one concurrent approval wins.
  try {
    const approved = await prisma.$transaction(async (tx) => {
      const changed = await tx.contentAsset.updateMany({
        where: { id: draft.id, status: { in: ["DRAFT", "IN_REVIEW"] } },
        data: { status: "APPROVED", approvedAt: new Date() },
      });
      if (changed.count === 0) {
        throw new Error("already approved");
      }

      return tx.contentAsset.findUniqueOrThrow({
        where: { id: draft.id },
        select: { id: true, status: true, approvedAt: true },
      });
    });

    // If this asset was also filed in the Approval Center, close that request
    // too — otherwise reviewers kept seeing a request for an already-approved
    // asset and could advance it a second time. Best-effort: approval of the
    // asset has already committed and must not fail because of the sync.
    try {
      const openRequest = await prisma.approvalRequest.findFirst({
        where: {
          organizationId,
          entityType: "content_asset",
          entityId: draft.id,
          stage: { notIn: ["APPROVED", "SCHEDULED", "REJECTED"] },
        },
        select: { id: true, businessBrainId: true },
      });
      if (openRequest) {
        const now = new Date();
        await prisma.approvalRequest.update({
          where: { id: openRequest.id },
          data: {
            stage: "APPROVED",
            approvedAt: now,
            managerApproved: true,
            managerReviewedAt: now,
          },
        });
        await logActivity({
          organizationId,
          businessBrainId: openRequest.businessBrainId,
          entityType: "content_asset",
          entityId: draft.id,
          action: "APPROVED",
          detail: { approvalId: openRequest.id, source: "content-studio" },
        });
      }
    } catch (syncError) {
      console.error("Approval Center sync failed after content approval:", syncError);
    }

    return NextResponse.json({ asset: approved }, { status: 200 });
  } catch (error) {
    if (error instanceof Error && error.message === "already approved") {
      return NextResponse.json(
        { error: "Only a DRAFT asset can be approved" },
        { status: 409 },
      );
    }
    throw error;
  }
}
