import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { z } from "zod";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { definitionOf, fullValidate, loadWorkflow } from "@/features/automations/server/workflows";
import { enqueueWorkflowRun } from "@/server/queues/workflow-queue";

// GET /api/workflows/[id]/runs — run history with step summaries
// POST — manual run (validates first; stays QUEUED if the queue is down)

const ManualRunSchema = z.object({
  idempotencyKey: z.string().min(8).max(128).optional(),
});

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const runs = await prisma.workflowRun.findMany({
    where: { workflowId: id, organizationId },
    orderBy: { createdAt: "desc" },
    take: 20,
    include: { steps: { orderBy: { createdAt: "asc" } } },
  });
  return NextResponse.json({ runs }, { status: 200 });
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const workflow = await loadWorkflow(organizationId, id);
  if (!workflow) {
    return NextResponse.json({ error: "Workflow not found" }, { status: 404 });
  }
  if (workflow.status !== "ACTIVE") {
    return NextResponse.json(
      { error: "Workflow must be ACTIVE to run. Validate and activate it first." },
      { status: 409 },
    );
  }
  const full = await fullValidate(organizationId, definitionOf(workflow as never));
  if (!full.ok) {
    return NextResponse.json({ error: "Workflow has unresolved blockers.", validation: full }, { status: 409 });
  }
  let rawBody: unknown = {};
  try {
    rawBody = await readJson(req);
  } catch {
    // No body — fine.
  }
  const body = ManualRunSchema.safeParse(rawBody);
  const key = (body.success && body.data.idempotencyKey) || `manual-${id}-${Date.now()}`;
  const existing = await prisma.workflowRun.findUnique({ where: { idempotencyKey: key } });
  if (existing) {
    return NextResponse.json({ run: existing, replayed: true }, { status: 200 });
  }
  const run = await prisma.workflowRun.create({
    data: {
      workflowId: id,
      organizationId,
      businessBrainId: workflow.businessBrainId,
      status: "QUEUED",
      workflowVersion: workflow.version,
      trigger: { kind: "manual" } as never,
      idempotencyKey: key,
    },
  });
  // Best-effort enqueue: a down queue leaves the run QUEUED for the next tick.
  const enqueued = await enqueueWorkflowRun(run.id, organizationId);
  return NextResponse.json({ run, enqueued }, { status: 201 });
}
