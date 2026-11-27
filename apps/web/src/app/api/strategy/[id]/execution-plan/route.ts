import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";

// GET /api/strategy/:id/execution-plan — 30/60/90 Plan (Module 2)
// Deterministic roadmap derived from the stored strategy: campaigns, channels,
// content pillars, budget and KPIs split into Foundation (days 1-30),
// Acceleration (31-60) and Scale (61-90). No LLM call — the strategy already
// holds the AI decisions; this only schedules them.

function asArray(v: unknown): Array<Record<string, unknown>> {
  return Array.isArray(v) ? (v as Array<Record<string, unknown>>) : [];
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const strategy = await prisma.marketingStrategy.findFirst({
    where: { id, organizationId },
    select: { id: true, status: true, campaigns: true, channels: true, contentPillars: true, budget: true, kpis: true, createdAt: true },
  });
  if (!strategy) {
    return NextResponse.json({ error: "Strategy not found" }, { status: 404 });
  }
  const campaigns = asArray(strategy.campaigns);
  const channels = asArray(strategy.channels);
  const pillars = asArray(strategy.contentPillars);
  const pick = (arr: Array<Record<string, unknown>>, n: number) =>
    arr.slice(0, n).map((c) => String(c.name ?? c.title ?? c.pillar ?? c.platform ?? "Untitled"));

  const plan = {
    strategyId: strategy.id,
    status: strategy.status,
    month30: {
      title: "Foundation — days 1–30",
      focus: "Publish the core: brand assets, first content pillar, one launch campaign on the top channel.",
      actions: [
        ...(pick(campaigns, 1).map((c) => `Launch campaign: ${c}`)),
        ...(pick(channels, 2).map((c) => `Activate channel: ${c}`)),
        ...(pick(pillars, 2).map((c) => `Publish content pillar: ${c}`)),
        "Set up analytics baselines (reach, engagement, cost per customer).",
      ],
    },
    month60: {
      title: "Acceleration — days 31–60",
      focus: "Double down on what moved: second campaign wave, first A/B experiment, retargeting audiences.",
      actions: [
        ...(pick(campaigns.slice(1), 2).map((c) => `Scale campaign: ${c}`)),
        "Run first A/B experiment (hook vs hook, same audience).",
        "Build warm + retargeting audiences from month-1 traffic.",
        ...(pick(pillars.slice(2), 2).map((c) => `Expand pillar: ${c}`)),
      ],
    },
    month90: {
      title: "Scale — days 61–90",
      focus: "Shift budget to winners, launch retention loop, lock the repeatable playbook.",
      actions: [
        "Reallocate budget to winning campaigns (cost per customer and return review).",
        "Launch retention + referral content from best performers.",
        "Document the winning hooks, audiences and price points.",
        "Plan next quarter from measured KPIs.",
      ],
    },
    budget: strategy.budget ?? null,
    kpis: strategy.kpis ?? null,
  };
  return NextResponse.json({ plan }, { status: 200 });
}
