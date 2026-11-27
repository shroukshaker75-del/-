import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";

// POST /api/content-calendar/:id/approve — approve a content calendar
//
// Approval semantics (strategy pattern, scoped to the month):
// 1. The chosen draft becomes the org's single APPROVED calendar for that
//    month — the plan future content generation reads.
// 2. Any previously APPROVED calendar of the SAME month is marked SUPERSEDED
//    (history kept; other months are never touched).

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

  const draft = await prisma.contentCalendar.findFirst({
    where: { id, organizationId },
    select: { id: true, month: true, status: true },
  });

  if (!draft) {
    return NextResponse.json({ error: "Calendar not found" }, { status: 404 });
  }
  if (draft.status !== "DRAFT") {
    return NextResponse.json(
      { error: "Only a DRAFT calendar can be approved" },
      { status: 409 },
    );
  }

  // Conditional approve + supersede in one transaction. The optimistic lock
  // (status: "DRAFT" in the WHERE) closes the race where two concurrent
  // approvals of different drafts of the same month both succeed and leave
  // two APPROVED rows: exactly one updateMany flips the status, the loser
  // sees count === 0 and gets a 409.
  try {
    const approved = await prisma.$transaction(async (tx) => {
      const changed = await tx.contentCalendar.updateMany({
        where: { id: draft.id, status: "DRAFT" },
        data: { status: "APPROVED", approvedAt: new Date() },
      });
      if (changed.count === 0) {
        throw new Error("already approved");
      }

      await tx.contentCalendar.updateMany({
        where: {
          organizationId,
          month: draft.month,
          status: "APPROVED",
          id: { not: draft.id },
        },
        data: { status: "SUPERSEDED" },
      });

      return tx.contentCalendar.findUniqueOrThrow({
        where: { id: draft.id },
        select: { id: true, status: true, approvedAt: true },
      });
    });

    return NextResponse.json({ calendar: approved }, { status: 200 });
  } catch (error) {
    if (error instanceof Error && error.message === "already approved") {
      return NextResponse.json(
        { error: "Only a DRAFT calendar can be approved" },
        { status: 409 },
      );
    }
    throw error;
  }
}
