import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { z } from "zod";
import { resolveOrganizationId } from "@/lib/org";
import { enqueueTrigger } from "@/lib/automation-queue";
import { AUTOMATION_TRIGGERS } from "@/lib/automations";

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
  if (expectedSecret && workerSecret !== expectedSecret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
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

  // Enqueue the automation trigger
  const enqueued = await enqueueTrigger(trigger, context ?? {}, { organizationId, businessBrainId, ruleId });

  if (!enqueued) {
    return NextResponse.json({ error: "Queue unavailable", fallback: "sync" }, { status: 503 });
  }

  return NextResponse.json({ ok: true, trigger, enqueued: true }, { status: 202 });
}