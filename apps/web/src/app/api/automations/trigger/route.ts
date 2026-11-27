import { readJson } from "@/server/http/body";
import { validWorkerSecret } from "@ai-marketing-os/domain/server";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { z } from "zod";

import { enqueueTrigger } from "@/server/queues/automation-queue";
import { AUTOMATION_TRIGGERS } from "@/features/automations/server/automations";

// ─── Worker-triggered automation endpoint ─────────────────────────────────────
// Workers call this to fire automation triggers asynchronously.
// POST /api/automations/trigger
// { trigger, organizationId, businessBrainId, context }

const TriggerSchema = z.object({
  trigger: z.enum(AUTOMATION_TRIGGERS),
  organizationId: z.string(),
  businessBrainId: z.string(),
  context: z.record(z.string(), z.unknown()).optional(),
  ruleId: z.string().optional(),
});

export async function POST(req: NextRequest) {
  // Verify this is an internal worker request (check for worker secret)
  const workerSecret = req.headers.get("x-worker-secret");
  const expectedSecret = process.env.WORKER_SECRET;
  if (!validWorkerSecret(workerSecret, expectedSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = TriggerSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }

  const { trigger, organizationId, businessBrainId, context, ruleId } = parsed.data;

  // Verify org exists
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { id: true } });
  if (!org) {
    return NextResponse.json({ error: "Organization not found" }, { status: 404 });
  }

  const brain = await prisma.businessBrain.findFirst({ where: { id: businessBrainId, organizationId }, select: { id: true } });
  if (!brain) return NextResponse.json({ error: "Business brain mismatch" }, { status: 403 });
  if (ruleId && !await prisma.automationRule.findFirst({ where: { id: ruleId, organizationId }, select: { id: true } })) return NextResponse.json({ error: "Rule forbidden" }, { status: 403 });
  // Enqueue the automation trigger
  const enqueued = await enqueueTrigger(trigger, { ...context, organizationId, businessBrainId }, { organizationId, businessBrainId, ruleId });

  if (!enqueued) {
    return NextResponse.json({ error: "Queue unavailable", fallback: "sync" }, { status: 503 });
  }

  return NextResponse.json({ ok: true, trigger, enqueued: true }, { status: 202 });
}