import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { z } from "zod";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { getAutopilotConfig } from "@/features/agents/server/learning";
import { applyAutopilotGate, describeLimits, type AutopilotLimits } from "@ai-marketing-os/domain";

const toJson = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

const PatchSchema = z.object({
  level: z.enum(["ASSISTANT", "COPILOT", "AUTOPILOT"]).optional(),
  enabled: z.boolean().optional(),
  limits: z
    .object({
      maxDailyBudgetIncreasePct: z.number().min(0).optional().nullable(),
      maxDailySpend: z.number().min(0).optional().nullable(),
      requireApprovalBeforePublish: z.boolean().optional(),
      requireBrandCompliance: z.boolean().optional(),
      allowedActions: z.array(z.enum(["increase_budget", "publish_content", "launch_ad"])).optional(),
    })
    .optional(),
  // POST/PATCH /api/autopilot with an action gates it and returns the verdict.
  action: z
    .object({
      action: z.enum(["increase_budget", "publish_content", "launch_ad"]),
      amount: z.number().optional(),
      currentBudget: z.number().optional(),
      approved: z.boolean().optional(),
      entity: z.string().optional(),
    })
    .optional(),
});

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();
  const config = await getAutopilotConfig(organizationId, brain.id);
  const limits = (config.limits ?? {}) as AutopilotLimits;
  return NextResponse.json({
    config,
    limits,
    levelDescription: describeLimits(limits),
  });
}

export async function PATCH(req: NextRequest) {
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
  const parsed = PatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }
  const d = parsed.data;
  const existing = await prisma.autopilotConfig.findFirst({ where: { organizationId, businessBrainId: brain.id } });
  const config = await prisma.autopilotConfig.upsert({
    where: { id: existing?.id ?? "" },
    create: {
      organizationId,
      businessBrainId: brain.id,
      level: d.level ?? "ASSISTANT",
      enabled: d.enabled ?? false,
      limits: d.limits ? toJson(d.limits) : ({} as Prisma.InputJsonValue),
    },
    update: {
      ...(d.level !== undefined ? { level: d.level } : {}),
      ...(d.enabled !== undefined ? { enabled: d.enabled } : {}),
      ...(d.limits !== undefined ? { limits: toJson(d.limits) } : {}),
    },
  });

  // If an action was supplied, run it through the gate and report the verdict.
  if (d.action) {
    const limits = (config.limits ?? {}) as AutopilotLimits;
    const verdict = applyAutopilotGate(config.level, config.enabled, limits, {
      action: d.action.action,
      amount: d.action.amount,
      currentBudget: d.action.currentBudget,
      approved: d.action.approved,
      entity: d.action.entity,
    });
    return NextResponse.json({ config, verdict });
  }

  return NextResponse.json({
    config,
    limits: (config.limits ?? {}) as AutopilotLimits,
    levelDescription: describeLimits((config.limits ?? {}) as AutopilotLimits),
  });
}