import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { WorkflowDraftSchema } from "@ai-marketing-os/domain";
import { z } from "zod";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { definitionOf, fullValidate, loadWorkflow } from "@/features/automations/server/workflows";
import { checkRateLimit, rateLimitResponse } from "@/server/security/rate-limit";

// GET /api/workflows/[id] — definition + versions + recent runs
// PATCH — save new version ({ draft }) | rename | status (DRAFT/ACTIVE/PAUSED)
// DELETE — remove definition, runs cascade

const PatchSchema = z.object({
  draft: WorkflowDraftSchema.optional(),
  name: z.string().trim().min(1).max(120).optional(),
  status: z.enum(["DRAFT", "ACTIVE", "PAUSED"]).optional(),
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
  const workflow = await prisma.workflow.findFirst({
    where: { id, organizationId },
    include: {
      versions: { orderBy: { version: "desc" }, take: 10 },
      runs: { orderBy: { createdAt: "desc" }, take: 10 },
      _count: { select: { runs: true } },
    },
  });
  if (!workflow) {
    return NextResponse.json({ error: "Workflow not found" }, { status: 404 });
  }
  return NextResponse.json({ workflow }, { status: 200 });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const rl = await checkRateLimit("MUTATE", req);
  if (!rl.allowed) return rateLimitResponse(rl.resetMs);

  const { id } = await params;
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
  const existing = await loadWorkflow(organizationId, id);
  if (!existing) {
    return NextResponse.json({ error: "Workflow not found" }, { status: 404 });
  }
  const d = parsed.data;

  // Activating is the point of no return: full validation must pass.
  if (d.status === "ACTIVE") {
    const current = d.draft ?? definitionOf(existing as never);
    const full = await fullValidate(organizationId, current);
    if (!full.ok) {
      return NextResponse.json(
        { error: "Workflow has unresolved blockers.", validation: full },
        { status: 409 },
      );
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    let version = existing.version;
    let nextRunAt: Date | null | undefined = undefined;
    if (d.draft) {
      version = existing.version + 1;
      await tx.workflowVersion.create({
        data: {
          workflowId: id,
          version,
          definition: { name: d.draft.name, goal: d.draft.goal ?? "", trigger: d.draft.trigger, steps: d.draft.steps } as never,
        },
      });
      const kind = d.draft.trigger.kind;
      if (kind === "manual" || kind === "event") nextRunAt = null;
      else if (d.draft.trigger.kind === "custom-dates") {
        const now = Date.now();
        const upcoming = (d.draft.trigger.dates ?? [])
          .map((x) => new Date(x).getTime())
          .filter((t) => !Number.isNaN(t) && t >= now)
          .sort((a, b) => a - b);
        nextRunAt = upcoming.length > 0 ? new Date(upcoming[0]) : null;
      } else if (d.draft.trigger.startAt) {
        const start = new Date(d.draft.trigger.startAt);
        nextRunAt = Number.isNaN(start.getTime()) ? new Date() : start;
      } else {
        nextRunAt = new Date();
      }
    }
    return tx.workflow.update({
      where: { id },
      data: {
        ...(d.name !== undefined ? { name: d.name } : {}),
        ...(d.status !== undefined ? { status: d.status } : {}),
        ...(d.draft
          ? {
              goal: d.draft.goal?.trim() || null,
              version,
              trigger: d.draft.trigger as never,
              steps: d.draft.steps as never,
              launchApprovalRequired: d.draft.launchApprovalRequired ?? false,
              maxCreditsPerRun: d.draft.maxCreditsPerRun ?? null,
              ...(nextRunAt !== undefined ? { nextRunAt } : {}),
            }
          : {}),
      },
    });
  });
  return NextResponse.json({ workflow: updated }, { status: 200 });
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const rl = await checkRateLimit("MUTATE", req);
  if (!rl.allowed) return rateLimitResponse(rl.resetMs);

  const { id } = await params;
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  await prisma.workflow.deleteMany({ where: { id, organizationId } });
  return NextResponse.json({ ok: true }, { status: 200 });
}
