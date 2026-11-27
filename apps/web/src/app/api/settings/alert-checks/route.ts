import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { getWorkspacePrefs } from "@/features/workspace/server/preferences";
import { formatWorkspaceMoney } from "@/features/workspace/contracts/format";

// POST /api/settings/alert-checks — run the Alert Dispatch Matrix checks.
// Body (optional): { checks?: ("briefing" | "churn" | "spike")[] } — defaults
// to every check the workspace enabled in its alert preferences.
//
// Each check reads REAL workspace data and writes an in-app Alert row on a
// hit (visible on /alerts). No scheduler, no external Slack, no SMS provider
// exists in this build, so:
//   • checks run on demand from the settings page ("Run checks now"),
//   • "Slack relay" is the in-app channel,
//   • SMS is reported as unavailable rather than faked.
// Duplicate guard: a check that already raised an unread alert with the same
// title in the last 24h reports `duplicate` instead of spamming a second row.

export const runtime = "nodejs";

const CHECKS = ["briefing", "churn", "spike"] as const;
type Check = (typeof CHECKS)[number];

export interface CheckResult {
  check: Check | "sms";
  status: "alerted" | "clear" | "skipped" | "duplicate";
  detail: string;
}

function daysAgo(n: number): Date {
  return new Date(Date.now() - n * 24 * 60 * 60 * 1000);
}

async function alreadyRaised(organizationId: string, title: string): Promise<boolean> {
  const existing = await prisma.alert.findFirst({
    where: { organizationId, title, read: false, createdAt: { gte: daysAgo(1) } },
    select: { id: true },
  });
  return existing !== null;
}

async function raise(organizationId: string, input: { title: string; detail: string; severity: string; href: string }): Promise<boolean> {
  if (await alreadyRaised(organizationId, input.title)) return false;
  await prisma.alert.create({
    data: {
      organizationId,
      title: input.title,
      detail: input.detail,
      severity: input.severity,
      href: input.href,
    },
  });
  return true;
}

async function runBriefing(organizationId: string): Promise<CheckResult> {
  const since30 = daysAgo(30);
  const since7 = daysAgo(7);
  const [revenue, newCustomers, churned, activeCampaigns, generations] = await Promise.all([
    prisma.revenue.aggregate({
      where: { organizationId, occurredAt: { gte: since30 } },
      _sum: { amount: true },
      _count: true,
    }),
    prisma.customer.count({ where: { organizationId, createdAt: { gte: since7 } } }),
    prisma.customer.count({ where: { organizationId, status: "CHURNED" } }),
    prisma.campaign.count({ where: { organizationId, status: "ACTIVE" } }).catch(() => 0),
    prisma.aiUsage.count({ where: { organizationId, createdAt: { gte: since7 }, success: true } }),
  ]);
  const total = revenue._sum.amount ?? 0;
  // F-005 Phase B: briefing money honours the workspace Operating Currency.
  // Fail-open via getWorkspacePrefs (unreadable prefs → USD, today's text).
  // Window boundaries (daysAgo 30/7) are check semantics, not display — kept.
  const prefs = await getWorkspacePrefs(organizationId);
  const detail =
    `Revenue (30d): ${formatWorkspaceMoney(total, prefs.currency, { compact: false, digits: 0 })} across ${revenue._count} records. ` +
    `New customers (7d): ${newCustomers}. Churned total: ${churned}. ` +
    `Active campaigns: ${activeCampaigns}. AI generations (7d): ${generations}.`;
  const created = await raise(organizationId, {
    title: "Daily Executive Briefing",
    detail,
    severity: "info",
    href: "/reports",
  });
  return {
    check: "briefing",
    status: created ? "alerted" : "duplicate",
    detail: created ? `Briefing posted to /alerts. ${detail}` : "A briefing from the last 24h is still unread — no duplicate posted.",
  };
}

async function runChurn(organizationId: string): Promise<CheckResult> {
  const recent = await prisma.customer.findMany({
    where: { organizationId, status: "CHURNED", updatedAt: { gte: daysAgo(30) } },
    select: { name: true },
    take: 10,
  });
  if (recent.length === 0) {
    return { check: "churn", status: "clear", detail: "No customers marked CHURNED in the last 30 days." };
  }
  const names = recent.map((c) => c.name).slice(0, 5).join(", ");
  const created = await raise(organizationId, {
    title: `Churn alarm: ${recent.length} customer(s) churned`,
    detail: `Customers marked CHURNED in the last 30 days: ${names}${recent.length > 5 ? ` +${recent.length - 5} more` : ""}. Review them in CRM → Customers.`,
    severity: "warning",
    href: "/crm/customers",
  });
  return {
    check: "churn",
    status: created ? "alerted" : "duplicate",
    detail: created
      ? `${recent.length} churned customer(s) in the last 30d — alarm posted.`
      : "A churn alarm from the last 24h is still unread — no duplicate posted.",
  };
}

async function runSpike(organizationId: string): Promise<CheckResult> {
  // Today's spend per campaign vs its own 7-day average (AdCampaignDaily rows
  // synced from Meta/Google/TikTok). A campaign with no history can't spike.
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const rows = await prisma.adCampaignDaily.findMany({
    where: { organizationId, forDate: { gte: daysAgo(8) } },
    select: { adCampaignId: true, forDate: true, spend: true },
  });
  if (rows.length === 0) {
    return { check: "spike", status: "skipped", detail: "No ad spend data synced yet — connect an ad account before this check means anything." };
  }
  const byCampaign = new Map<string, { today: number; past: number[] }>();
  for (const row of rows) {
    const entry = byCampaign.get(row.adCampaignId) ?? { today: 0, past: [] };
    if (row.forDate >= today) entry.today += row.spend;
    else entry.past.push(row.spend);
    byCampaign.set(row.adCampaignId, entry);
  }
  const spiked: { id: string; today: number; avg: number; pct: number }[] = [];
  for (const [id, entry] of byCampaign) {
    if (entry.past.length < 3) continue;
    const avg = entry.past.reduce((a, b) => a + b, 0) / entry.past.length;
    if (avg <= 0) continue;
    const pct = ((entry.today - avg) / avg) * 100;
    if (pct > 25) spiked.push({ id, today: entry.today, avg, pct });
  }
  if (spiked.length === 0) {
    return { check: "spike", status: "clear", detail: `Checked ${byCampaign.size} campaign(s) — no intraday surge over +25% vs the 7-day average.` };
  }
  const campaigns = await prisma.adCampaign.findMany({
    where: { id: { in: spiked.map((s) => s.id) } },
    select: { id: true, name: true, platform: true },
  });
  const nameOf = (id: string) => campaigns.find((c) => c.id === id)?.name ?? id.slice(0, 8);
  // F-005 Phase B: spike money honours the workspace Operating Currency.
  // The 'today vs 7-day average' window stays server-local (check semantics).
  const spikePrefs = await getWorkspacePrefs(organizationId);
  const money2 = (v: number) => formatWorkspaceMoney(v, spikePrefs.currency, { compact: false, digits: 2 });
  const detail = spiked
    .map((s) => `${nameOf(s.id)}: ${money2(s.today)} today vs ${money2(s.avg)} avg (+${s.pct.toFixed(0)}%)`)
    .join("; ");
  const created = await raise(organizationId, {
    title: `Spend spike: ${spiked.length} campaign(s) over +25%`,
    detail,
    severity: "warning",
    href: "/ads",
  });
  return {
    check: "spike",
    status: created ? "alerted" : "duplicate",
    detail: created ? `${detail} — alarm posted.` : "A spike alarm from the last 24h is still unread — no duplicate posted.",
  };
}

export async function POST(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }

  let requested: Check[] | null = null;
  try {
    const body = (await readJson(req)) as { checks?: unknown };
    if (Array.isArray(body.checks)) {
      requested = body.checks.filter((c): c is Check => (CHECKS as readonly string[]).includes(String(c)));
    }
  } catch {
    requested = null;
  }

  // Default: every check the workspace left enabled in its preferences.
  let enabled = new Set<Check>(CHECKS);
  if (!requested) {
    try {
      const org = await prisma.organization.findUnique({
        where: { id: organizationId },
        select: { settings: true },
      });
      const prefs = (org?.settings ?? {}) as Record<string, unknown>;
      const alerts = (prefs.alerts ?? {}) as Record<string, unknown>;
      enabled = new Set(CHECKS.filter((c) => alerts[c] !== false));
    } catch {
      // Unreadable preferences → run everything rather than nothing.
    }
  } else {
    enabled = new Set(requested);
  }

  const results: CheckResult[] = [];
  try {
    if (enabled.has("briefing")) results.push(await runBriefing(organizationId));
    if (enabled.has("churn")) results.push(await runChurn(organizationId));
    if (enabled.has("spike")) results.push(await runSpike(organizationId));
  } catch (error) {
    console.error("[settings/alert-checks] failed:", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "ALERT_CHECKS_FAILED" }, { status: 500 });
  }

  // SMS has no provider in this build — reported, never faked.
  results.push({
    check: "sms",
    status: "skipped",
    detail: "No SMS provider connected — Emergency SMS Broadcast stays off until one is (e.g. Twilio).",
  });

  return NextResponse.json({ results }, { status: 200 });
}
