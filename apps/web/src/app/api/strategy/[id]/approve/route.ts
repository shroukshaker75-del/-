import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { resolveCallerRole } from "@/features/strategy/server/plan-workflow";

// POST /api/strategy/:id/approve — approve a marketing strategy.
//
// Supersede semantics: the draft becomes APPROVED; the previously APPROVED
// row becomes SUPERSEDED with a pointer to its replacement (history kept).
// Old assumptions are marked OBSOLETE where the new plan tracks the same key.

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
  const role = await resolveCallerRole(req, organizationId);
  if (!["OWNER", "ADMIN"].includes(role)) {
    return NextResponse.json({ error: "insufficient_role", required: ["OWNER", "ADMIN"] }, { status: 403 });
  }

  let notes: string | undefined;
  try {
    const body = (await readJson(req)) as { notes?: unknown };
    if (typeof body.notes === "string") notes = body.notes.slice(0, 500);
  } catch {
    // no body — fine
  }

  const draft = await prisma.marketingStrategy.findFirst({
    where: { id, organizationId },
    select: { id: true, status: true },
  });

  if (!draft) {
    return NextResponse.json({ error: "Strategy not found" }, { status: 404 });
  }
  if (draft.status !== "DRAFT") {
    return NextResponse.json(
      { error: "Only a DRAFT strategy can be approved" },
      { status: 409 },
    );
  }

  const result = await prisma.$transaction(async (tx) => {
    const current = await tx.marketingStrategy.findFirst({
      where: { organizationId, status: "APPROVED" },
      select: { id: true },
    });

    if (current) {
      await tx.marketingStrategy.update({
        where: { id: current.id },
        data: { status: "SUPERSEDED", supersededById: draft.id, supersededAt: new Date() },
      });
    }

    const approved = await tx.marketingStrategy.update({
      where: { id: draft.id },
      data: {
        status: "APPROVED",
        approvedAt: new Date(),
        approvedBy: role,
        approvalNotes: notes ?? null,
        generationStatus: "READY",
      },
      select: { id: true, status: true, approvedAt: true, planVersion: true },
    });

    return { approved, supersededId: current?.id ?? null };
  });

  // Reconcile assumptions: old rows tracking the same key become OBSOLETE.
  if (result.supersededId) {
    const [oldKeys, newKeys] = await Promise.all([
      prisma.planAssumption.findMany({ where: { organizationId, strategyId: result.supersededId }, select: { id: true, key: true } }).catch(() => []),
      prisma.planAssumption.findMany({ where: { organizationId, strategyId: id }, select: { key: true } }).catch(() => []),
    ]);
    const newKeySet = new Set(newKeys.map((k) => k.key));
    const obsoleteIds = oldKeys.filter((o) => newKeySet.has(o.key)).map((o) => o.id);
    if (obsoleteIds.length > 0) {
      await prisma.planAssumption.updateMany({
        where: { id: { in: obsoleteIds } },
        data: { state: "OBSOLETE", resolvedAt: new Date() },
      }).catch(() => {});
    }
  }

  return NextResponse.json(
    { strategy: result.approved, supersededStrategyId: result.supersededId },
    { status: 200 },
  );
}
