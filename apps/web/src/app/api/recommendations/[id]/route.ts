import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { z } from "zod";
import { resolveOrganizationId } from "@/server/tenancy/org";

const PatchSchema = z.object({
  status: z.enum(["OPEN", "ACKNOWLEDGED", "DONE", "DISMISSED"]).optional(),
  reason: z.string().trim().max(500).optional(),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const { id } = await params;
  const existing = await prisma.recommendation.findFirst({ where: { id, organizationId } });
  if (!existing) {
    return NextResponse.json({ error: "Recommendation not found" }, { status: 404 });
  }
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = PatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }
  const recommendation = await prisma.recommendation.update({
    where: { id },
    data: { status: parsed.data.status ?? "OPEN" },
  });

  // Rejection is a learning signal (§6.5): keep it so the AI doesn't re-suggest.
  if (parsed.data.status === "DISMISSED") {
    await prisma.marketingLearning.create({
      data: {
        organizationId,
        businessBrainId: existing.businessBrainId,
        finding: `Recommendation rejected: ${existing.title}${parsed.data.reason ? ` — ${parsed.data.reason}` : ""}`,
        confidence: "HIGH",
        evidence: { recommendationId: existing.id, category: existing.category } as unknown as import("@ai-marketing-os/db").Prisma.InputJsonValue,
        source: "RECOMMENDATION",
        status: "ACTIVE",
      },
    }).catch(() => {});
    // Cancel any pending approval request for this recommendation.
    await prisma.approvalRequest.updateMany({
      where: { organizationId, entityType: "recommendation", entityId: id, stage: { in: ["AI_DRAFT", "MANAGER_REVIEW", "CLIENT_REVIEW"] } },
      data: { stage: "REJECTED", note: parsed.data.reason ?? "Rejected from plan page" },
    }).catch(() => {});
  }

  return NextResponse.json({ recommendation });
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const { id } = await params;
  const existing = await prisma.recommendation.findFirst({ where: { id, organizationId } });
  if (!existing) {
    return NextResponse.json({ error: "Recommendation not found" }, { status: 404 });
  }
  await prisma.recommendation.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}