import { prisma } from "@ai-marketing-os/db";
import { readJson } from "@/server/http/body";
import { getCurrentUser } from "@/server/auth/session";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { resolveOrganizationId } from "@/server/tenancy/org";
import {
  advanceApprovalById,
  assignApprovalReviewer,
  deleteApprovalRequest,
  getApprovalRequest,
} from "@/features/approvals/server/service";

const AdvanceSchema = z.object({
  actor: z.enum(["MANAGER", "CLIENT", "SYSTEM"]),
  approved: z.boolean(),
  userId: z.string().optional(),
  note: z.string().optional().or(z.literal("")),
  scheduledFor: z.string().datetime().optional().or(z.literal("")),
});

const AssignSchema = z.object({
  assignedReviewerId: z.string().nullable(),
});

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const human = await getCurrentUser();
  if (!human) return NextResponse.json({ error: "AUTH_REQUIRED" }, { status: 401 });
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const { id } = await params;
  const request = await getApprovalRequest(organizationId, id);
  if (!request) {
    return NextResponse.json({ error: "Approval request not found" }, { status: 404 });
  }
  return NextResponse.json({ request });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const human = await getCurrentUser();
  if (!human) return NextResponse.json({ error: "AUTH_REQUIRED" }, { status: 401 });
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const { id } = await params;
  const membership = await prisma.userOrganization.findUnique({ where: { userId_organizationId: { userId: human.id, organizationId } } });
  const approval = await getApprovalRequest(organizationId, id);
  if (!membership || (membership.role === "MEMBER" && approval?.assignedReviewerId !== human.id)) return NextResponse.json({ error: "ROLE_FORBIDDEN" }, { status: 403 });
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (rawBody && typeof rawBody === "object" && "assignedReviewerId" in rawBody &&
    !("actor" in rawBody)) {
    if (membership.role === "MEMBER") return NextResponse.json({ error: "ROLE_FORBIDDEN" }, { status: 403 });
    const parsed = AssignSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
    }
    const updated = await assignApprovalReviewer(
      organizationId,
      id,
      parsed.data.assignedReviewerId,
    );
    return NextResponse.json({ request: updated });
  }

  const parsed = AdvanceSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }
  try {
    const request = await advanceApprovalById(organizationId, id, {
      actor: "MANAGER",
      approved: parsed.data.approved,
      userId: human.id,
      note: parsed.data.note || null,
      scheduledFor: parsed.data.scheduledFor ? new Date(parsed.data.scheduledFor) : undefined,
    });
    return NextResponse.json({ request });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to advance approval" },
      { status: 400 },
    );
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const human = await getCurrentUser();
  if (!human) return NextResponse.json({ error: "AUTH_REQUIRED" }, { status: 401 });
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const { id } = await params;
  const existing = await getApprovalRequest(organizationId, id);
  if (!existing) {
    return NextResponse.json({ error: "Approval request not found" }, { status: 404 });
  }
  const member = await prisma.userOrganization.findUnique({ where: { userId_organizationId: { userId: human.id, organizationId } } });
  if (!member || (member.role === "MEMBER" && existing.requestedById !== human.id && existing.assignedReviewerId !== human.id)) return NextResponse.json({ error: "ROLE_FORBIDDEN" }, { status: 403 });
  await deleteApprovalRequest(organizationId, id);
  return NextResponse.json({ ok: true });
}