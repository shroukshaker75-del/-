import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { z } from "zod";
import { resolveOrganizationId } from "@/server/tenancy/org";

// GET /api/workflows/runs/[runId] — one run with step runs
// PATCH — { status: "PAUSED" | "CANCELLED" } by the customer, or "QUEUED" to
// resume a paused run. Terminal runs (COMPLETED/FAILED/CANCELLED) are final.

const PatchSchema = z.object({
  status: z.enum(["PAUSED", "CANCELLED", "QUEUED"]),
});

const TERMINAL = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
) {
  const { runId } = await params;
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const run = await prisma.workflowRun.findFirst({
    where: { id: runId, organizationId },
    include: { steps: { orderBy: { createdAt: "asc" } }, workflow: { select: { id: true, name: true } } },
  });
  if (!run) {
    return NextResponse.json({ error: "Run not found" }, { status: 404 });
  }
  return NextResponse.json({ run }, { status: 200 });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
) {
  const { runId } = await params;
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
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
  const run = await prisma.workflowRun.findFirst({ where: { id: runId, organizationId } });
  if (!run) {
    return NextResponse.json({ error: "Run not found" }, { status: 404 });
  }
  if (TERMINAL.has(run.status)) {
    return NextResponse.json(
      { error: `Run is already ${run.status} — terminal runs cannot change.` },
      { status: 409 },
    );
  }
  if (parsed.data.status === "QUEUED" && run.status !== "PAUSED") {
    return NextResponse.json({ error: "Only a PAUSED run can be resumed." }, { status: 409 });
  }
  const updated = await prisma.workflowRun.update({
    where: { id: runId },
    data: {
      status: parsed.data.status,
      ...(parsed.data.status === "CANCELLED" ? { finishedAt: new Date(), error: "Cancelled by customer." } : {}),
    },
  });
  return NextResponse.json({ run: updated }, { status: 200 });
}
