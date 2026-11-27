import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import "@ai-marketing-os/db";
import { z } from "zod";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { enqueueWorkflow } from "@/server/queues/automation-queue";
import { AUTOMATION_ACTIONS } from "@/features/automations/server/automations";
import { extractPlatforms, requireActiveSocialAccounts } from "@/features/publishing/server/accounts";

// ─── Workflow types (matching worker) ─────────────────────────────────────────
const WorkflowStepSchema = z.object({
  id: z.string().min(1).max(64),
  action: z.enum(AUTOMATION_ACTIONS),
  config: z.record(z.string(), z.unknown()),
  condition: z.string().optional(),
  retry: z.object({ attempts: z.number().min(1).max(10), backoffMs: z.number().min(100).max(60_000) }).optional(),
  timeoutMs: z.number().min(1_000).max(300_000).optional(),
});

const WorkflowSchema = z.object({
  name: z.string().min(1).max(120),
  steps: z.array(WorkflowStepSchema).min(1).max(20),
  stopOnFailure: z.boolean().default(true),
  rollbackSteps: z.array(WorkflowStepSchema).optional(),
});

// POST body wraps the workflow so callers can also pass execution context
// and ask for an immediate run alongside the enqueue.
const WorkflowRequestSchema = z.object({
  workflow: WorkflowSchema,
  context: z.record(z.string(), z.unknown()).optional(),
  runNow: z.boolean().optional(),
});

// GET /api/automations/workflows — list saved workflows
// POST /api/automations/workflows — create and optionally run a workflow

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }

  // For now, workflows are defined inline. In the future, we could persist them.
  // Return available actions for workflow builder UI.
  return NextResponse.json({
    actions: AUTOMATION_ACTIONS,
    exampleWorkflows: [
      {
        name: "New Lead Welcome",
        steps: [
          { id: "alert_sales", action: "CREATE_ALERT", config: { title: "New Lead!", severity: "high" } },
          { id: "create_task", action: "CREATE_TASK", config: { title: "Contact new lead", priority: "HIGH" } },
          { id: "log_metric", action: "LOG_METRIC", config: { name: "leads_created", value: 1 } },
        ],
        stopOnFailure: false,
      },
      {
        name: "Video Complete → Publish",
        steps: [
          { id: "generate_copy", action: "GENERATE_CONTENT", config: { type: "social_post", brief: "Promote new video" } },
          { id: "publish", action: "PUBLISH_CONTENT", config: {} },
        ],
        stopOnFailure: true,
      },
    ],
  });
}

export async function POST(req: NextRequest) {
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

  const parsed = WorkflowRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }

  const { workflow: workflowDef, context, runNow } = parsed.data;

  // Any publishing step needs a genuinely connected account before the job is
  // queued. Non-publishing workflows still run without one.
  const publishingSteps = [...workflowDef.steps, ...(workflowDef.rollbackSteps ?? [])].filter(
    (step) => step.action === "PUBLISH_CONTENT",
  );
  if (publishingSteps.length > 0) {
    const platforms = publishingSteps.flatMap((step) => extractPlatforms(step.config));
    const gate = await requireActiveSocialAccounts(organizationId, platforms);
    if (gate) return gate;
  }

  // Enqueue the workflow
  const enqueued = await enqueueWorkflow(workflowDef, context ?? {}, {
    organizationId,
    businessBrainId: brain.id,
  });

  if (!enqueued) {
    return NextResponse.json({ error: "Queue unavailable" }, { status: 503 });
  }

  return NextResponse.json({
    ok: true,
    workflow: workflowDef.name,
    enqueued: true,
    runNow: !!runNow,
  });
}