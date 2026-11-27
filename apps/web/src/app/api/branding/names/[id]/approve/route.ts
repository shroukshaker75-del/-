import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";

// POST /api/branding/names/:id/approve — approve ONE name idea
//
// Approval semantics:
// 1. The chosen idea becomes the org's APPROVED name for its target.
// 2. Other DRAFT ideas for the SAME target are marked SUPERSEDED (kept for
//    history), as is any previously APPROVED name for that target.
// 3. For target=business, the approved name syncs into the Brand entity's
//    brandName (and the BusinessBrain's businessName stays as the legal name).
//
// Nothing is ever registered — domains/handles stay suggestions.

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  const idea = await prisma.brandNameIdea.findFirst({
    where: { id, organizationId },
    select: { id: true, status: true, target: true, name: true },
  });

  if (!idea) {
    return NextResponse.json({ error: "Name idea not found" }, { status: 404 });
  }
  if (idea.status !== "DRAFT") {
    return NextResponse.json(
      { error: "Only a DRAFT name idea can be approved" },
      { status: 409 },
    );
  }

  const approved = await prisma.$transaction(async (tx) => {
    // Supersede other drafts for the same target + any previous approved name.
    await tx.brandNameIdea.updateMany({
      where: { organizationId, target: idea.target, status: "DRAFT", id: { not: idea.id } },
      data: { status: "SUPERSEDED" },
    });
    await tx.brandNameIdea.updateMany({
      where: { organizationId, target: idea.target, status: "APPROVED" },
      data: { status: "SUPERSEDED" },
    });

    const row = await tx.brandNameIdea.update({
      where: { id: idea.id },
      data: { status: "APPROVED", approvedAt: new Date() },
      select: { id: true, status: true, target: true, name: true, approvedAt: true },
    });

    // Business-target names sync into the Brand entity.
    if (row.target === "business") {
      const brain = await tx.businessBrain.findFirst({
        where: { organizationId },
        select: { id: true },
      });
      if (brain) {
        const existingBrand = await tx.brand.findFirst({
          where: { organizationId },
          select: { id: true },
        });
        if (existingBrand) {
          await tx.brand.update({
            where: { id: existingBrand.id },
            data: { brandName: row.name },
          });
        } else {
          await tx.brand.create({
            data: { organizationId, businessBrainId: brain.id, brandName: row.name },
          });
        }
      }
    }

    return row;
  });

  return NextResponse.json({ idea: approved }, { status: 200 });
}
