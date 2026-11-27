import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { evaluateAutomations, type AutomationTrigger } from "@/features/automations/server/automations";
import { checkRateLimit, rateLimitResponse } from "@/server/security/rate-limit";

// POST /api/automations/:id/run — test a single rule.
//
// Default is a true dry run: nothing is created, moved, archived or counted.
// The response explains what the action *would* do, so a rule that is missing
// config (or needs the worker) is visible instead of silently succeeding.
//
// Body: { dryRun?: boolean }   (defaults to true)
// Set dryRun:false deliberately to execute against the sample context below.

export async function POST(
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

  const body = await readJson(req).catch(() => ({})) as { dryRun?: boolean };
  const dryRun = body?.dryRun !== false;

  const rule = await prisma.automationRule.findFirst({
    where: { id, organizationId },
    select: {
      id: true,
      businessBrainId: true,
      trigger: true,
      name: true,
      action: true,
    },
  });
  if (!rule) {
    return NextResponse.json({ error: "Rule not found" }, { status: 404 });
  }

  // Give the preview realistic context: actions like SET_LEAD_STATUS or
  // ARCHIVE_INBOX need an entity to describe. In a dry run nothing is touched.
  // For a deliberate live test, this uses the most recent lead/message —
  // never the whole trigger fan-out.
  const [lead, inbox] = await Promise.all([
    prisma.lead.findFirst({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      select: { id: true, score: true },
    }).catch(() => null),
    prisma.inboxMessage.findFirst({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      select: { id: true, category: true },
    }).catch(() => null),
  ]);

  const results = await evaluateAutomations(
    rule.trigger as AutomationTrigger,
    {
      organizationId,
      businessBrainId: rule.businessBrainId,
      leadId: lead?.id,
      leadScore: lead?.score ?? null,
      inboxId: inbox?.id,
      inboxCategory: inbox?.category,
      userId: "system",
      sampleContext: true,
    },
    { ruleId: rule.id, dryRun },
  );

  return NextResponse.json(
    {
      rule: {
        id: rule.id,
        name: rule.name,
        trigger: rule.trigger,
        action: rule.action,
      },
      dryRun,
      sampleContext: {
        leadId: lead?.id ?? null,
        inboxId: inbox?.id ?? null,
      },
      results,
    },
    { status: 200 },
  );
}
