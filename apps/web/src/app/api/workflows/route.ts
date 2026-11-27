import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { WorkflowDraftSchema } from "@ai-marketing-os/domain";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { requireActiveSocialAccounts } from "@/features/publishing/server/accounts";
import { fullValidate } from "@/features/automations/server/workflows";
import { checkRateLimit, rateLimitResponse } from "@/server/security/rate-limit";

// GET /api/workflows — list definitions with run counts
// POST /api/workflows — validate + save as DRAFT (version 1)

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const workflows = await prisma.workflow.findMany({
    where: { organizationId },
    orderBy: { updatedAt: "desc" },
    include: {
      _count: { select: { runs: true } },
      runs: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true, status: true, createdAt: true } },
    },
  });
  return NextResponse.json({ workflows }, { status: 200 });
}

export async function POST(req: NextRequest) {
  const rl = await checkRateLimit("MUTATE", req);
  if (!rl.allowed) return rateLimitResponse(rl.resetMs);

  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = WorkflowDraftSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }
  // Drafts are inert until activated, but a workflow whose steps need social
  // accounts is still refused early so customers never build on sand.
  const gate = await requireActiveSocialAccounts(organizationId);
  if (gate) return gate;
  const d = parsed.data;
  const full = await fullValidate(organizationId, d);
  const workflow = await prisma.$transaction(async (tx) => {
    const wf = await tx.workflow.create({
      data: {
        organizationId,
        businessBrainId: brain.id,
        name: d.name.trim(),
        goal: d.goal?.trim() || null,
        version: 1,
        status: "DRAFT",
        trigger: d.trigger as never,
        steps: d.steps as never,
        launchApprovalRequired: d.launchApprovalRequired ?? false,
        maxCreditsPerRun: d.maxCreditsPerRun ?? null,
        nextRunAt: initialNextRun(d.trigger as never),
      },
    });
    await tx.workflowVersion.create({
      data: {
        workflowId: wf.id,
        version: 1,
        definition: { name: d.name, goal: d.goal ?? "", trigger: d.trigger, steps: d.steps } as never,
      },
    });
    return wf;
  });
  return NextResponse.json({ workflow, validation: full }, { status: 201 });
}

function initialNextRun(trigger: { kind: string; startAt?: string; dates?: string[] }): Date | null {
  const now = new Date();
  if (trigger.kind === "custom-dates") {
    const upcoming = (trigger.dates ?? [])
      .map((d) => new Date(d).getTime())
      .filter((t) => !Number.isNaN(t) && t >= now.getTime())
      .sort((a, b) => a - b);
    return upcoming.length > 0 ? new Date(upcoming[0]) : null;
  }
  if (trigger.kind === "once" || trigger.kind === "hourly" || trigger.kind === "daily" || trigger.kind === "weekly" || trigger.kind === "monthly") {
    const start = trigger.startAt ? new Date(trigger.startAt) : now;
    return Number.isNaN(start.getTime()) ? now : start;
  }
  return null;
}
