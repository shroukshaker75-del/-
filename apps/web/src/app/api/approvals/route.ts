import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireOrg, resolveOrganizationId, orgErrorResponse, OrgAccessError } from "@/server/tenancy/org";
import { checkRateLimit, rateLimitResponse } from "@/server/security/rate-limit";
import {
  listApprovalRequests,
  submitForApproval,
} from "@/features/approvals/server/service";

const SubmitSchema = z.object({
  organizationId: z.string().optional(),
  entityType: z.string().min(1),
  entityId: z.string().min(1),
  title: z.string().min(1),
  snapshot: z.unknown().optional(),
  workflow: z.enum(["INTERNAL", "AGENCY"]).default("AGENCY"),
  requestedById: z.string().optional(),
  assignedReviewerId: z.string().optional(),
  clientName: z.string().optional().or(z.literal("")),
  clientEmail: z.string().optional().or(z.literal("")),
  note: z.string().optional().or(z.literal("")),
  dueAt: z.string().datetime().optional().or(z.literal("")),
});

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const url = new URL(req.url);
  const stage = url.searchParams.get("stage") ?? undefined;
  const workflow = url.searchParams.get("workflow") ?? undefined;
  const entityType = url.searchParams.get("entityType") ?? undefined;
  const assignedTo = url.searchParams.get("assignedTo") ?? undefined;
  const requests = await listApprovalRequests(organizationId, {
    ...(stage ? { stage: stage as never } : {}),
    ...(workflow === "INTERNAL" || workflow === "AGENCY" ? { workflow } : {}),
    ...(entityType ? { entityType } : {}),
    ...(assignedTo ? { assignedTo } : {}),
  });
  return NextResponse.json({ requests });
}

export async function POST(req: NextRequest) {
  // Filing an approval (including agency playbook deploys) creates a
  // workflow record: any workspace member may file, cross-tenant calls are
  // refused (403). When a session exists, the filer is the signed-in user —
  // a client-supplied `requestedById` for someone else is ignored.
  const rl = await checkRateLimit("GENERATE", req);
  if (!rl.allowed) return rateLimitResponse(rl.resetMs);
  let organizationId: string;
  let filerId: string | null;
  try {
    const ctx = await requireOrg(req, { minRole: "MEMBER" });
    organizationId = ctx.organizationId;
    filerId = ctx.userId;
  } catch (error) {
    if (error instanceof OrgAccessError) return orgErrorResponse(error);
    throw error;
  }
  if (!filerId) return NextResponse.json({ error: "AUTH_REQUIRED" }, { status: 401 });
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = SubmitSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }
  const d = parsed.data;
  try {
    const request = await submitForApproval({
      organizationId,
      entityType: d.entityType,
      entityId: d.entityId,
      title: d.title,
      snapshot: d.snapshot,
      workflow: d.workflow,
      requestedById: filerId,
      assignedReviewerId: d.assignedReviewerId,
      clientName: d.clientName || null,
      clientEmail: d.clientEmail || null,
      note: d.note || null,
      dueAt: d.dueAt ? new Date(d.dueAt) : undefined,
    });
    return NextResponse.json({ request }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to submit";
    // Duplicate submissions are a client-state conflict, not a server fault.
    const status = message.startsWith("An approval request is already open") ? 409 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
