import { prisma, Prisma } from "@ai-marketing-os/db";
import {
  scoreLead,
  buildSalesInsights,
  type LeadScoreLabel,
  type SourceSalesRow,
  type SalesInsight,
} from "@ai-marketing-os/domain";

// ─── Features 50–52: CRM orchestration (web layer) ───────────────────────────
// Leads → Customers → Deals → Revenue funnel, deterministic lead scoring, and
// cross-source sales insights. Decision math lives in the domain package; this
// file only moves data in and out of Prisma.

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

// ─── Feature 51: AI lead scoring (auto, on every create/update) ──────────────

export interface LeadScoringInput {
  source?: string;
  platform?: string | null;
  pagesViewed?: unknown;
  messages?: unknown;
  productInterest?: string | null;
  purchaseIntent?: number | null;
  engagementSignals?: unknown;
  status?: string | null;
}

export function scoreFromLeadInput(input: LeadScoringInput): {
  score: LeadScoreLabel;
  scoreReason: string;
  scoreBreakdown: Prisma.InputJsonValue;
  lastScoredAt: Date;
} {
  const result = scoreLead({
    source: input.source ?? "MANUAL",
    platform: input.platform ?? null,
    pagesViewed: Array.isArray(input.pagesViewed) ? input.pagesViewed : undefined,
    messages: Array.isArray(input.messages) ? input.messages : undefined,
    productInterest: input.productInterest ?? null,
    purchaseIntent: typeof input.purchaseIntent === "number" ? input.purchaseIntent : null,
    engagementSignals: input.engagementSignals ?? undefined,
    status: input.status ?? null,
  });
  return {
    score: result.label,
    scoreReason: result.reason,
    scoreBreakdown: toJson(result.factors),
    lastScoredAt: new Date(),
  };
}

// ─── Feature 52: cross-source sales rows (TikTok leads / Google AOV) ─────────

/** Canonical source key for a lead/revenue/deal row (platform preferred). */
function sourceKey(platform?: string | null, fallback?: string | null): string {
  const p = platform?.trim();
  if (p) return p.toUpperCase();
  const f = fallback?.trim();
  return f ? f.toUpperCase() : "OTHER";
}

export async function collectSourceSalesRows(organizationId: string): Promise<SourceSalesRow[]> {
  const [leads, revenueRows, campaigns] = await Promise.all([
    prisma.lead.findMany({
      where: { organizationId },
      select: { source: true, sourcePlatform: true, convertedAt: true },
    }),
    prisma.revenue.findMany({
      where: { organizationId },
      select: { amount: true, sourcePlatform: true, sourceCampaign: true },
    }),
    prisma.adCampaign.findMany({
      where: { organizationId },
      select: { platform: true, dailyMetrics: { select: { spend: true } } },
    }),
  ]);

  const map = new Map<string, SourceSalesRow>();
  const row = (key: string): SourceSalesRow => {
    let r = map.get(key);
    if (!r) {
      r = { source: key, leads: 0, customers: 0, revenue: 0, spend: null };
      map.set(key, r);
    }
    return r;
  };

  for (const l of leads) {
    const r = row(sourceKey(l.sourcePlatform, l.source));
    r.leads += 1;
    if (l.convertedAt) r.customers += 1;
  }
  for (const rev of revenueRows) {
    row(sourceKey(rev.sourcePlatform, rev.sourceCampaign)).revenue += rev.amount;
  }
  for (const c of campaigns) {
    const r = row(sourceKey(c.platform, null));
    const spend = c.dailyMetrics.reduce((s, d) => s + (d.spend || 0), 0);
    r.spend = (r.spend ?? 0) + spend;
  }

  return [...map.values()].sort((a, b) => b.leads - a.leads);
}

// ─── Feature 50: CRM overview hub ─────────────────────────────────────────────

export async function buildCrmOverview(organizationId: string) {
  const [leadTotals, leadsByScore, leadsByStatus, customers, openDeals, revenueAgg, sources] =
    await Promise.all([
      prisma.lead.count({ where: { organizationId } }),
      prisma.lead.groupBy({ by: ["score"], where: { organizationId }, _count: { id: true } }),
      prisma.lead.groupBy({ by: ["status"], where: { organizationId }, _count: { id: true } }),
      prisma.customer.findMany({
        where: { organizationId },
        orderBy: { createdAt: "desc" },
        take: 5,
        select: { id: true, name: true, email: true, company: true, status: true, totalRevenue: true, lastPurchaseAt: true },
      }),
      prisma.deal.aggregate({
        where: { organizationId, status: "OPEN" },
        _count: { id: true },
        _sum: { value: true },
      }),
      prisma.revenue.aggregate({ where: { organizationId }, _sum: { amount: true } }),
      collectSourceSalesRows(organizationId),
    ]);

  const insights: SalesInsight[] = buildSalesInsights(sources);

  return {
    leads: {
      total: leadTotals,
      byScore: Object.fromEntries(leadsByScore.map((t) => [t.score, t._count.id])),
      byStatus: Object.fromEntries(leadsByStatus.map((t) => [t.status, t._count.id])),
    },
    customers: { recent: customers },
    pipeline: { openDeals: openDeals._count.id, openValue: openDeals._sum.value ?? 0 },
    revenue: { total: revenueAgg._sum.amount ?? 0 },
    sources,
    insights,
    generatedAt: new Date().toISOString(),
  };
}

// ─── Feature 50: Ad → Lead → Customer → Revenue chain ─────────────────────────

export async function convertLeadToCustomer(
  organizationId: string,
  leadId: string,
  opts: { dealValue?: number; revenue?: number; product?: string; sourceKey?: string } = {},
) {
  const lead = await prisma.lead.findFirst({ where: { id: leadId, organizationId } });
  if (!lead) throw new Error("Lead not found");

  const customer = await prisma.customer.upsert({
    where: { leadId },
    create: {
      organizationId,
      businessBrainId: lead.businessBrainId,
      leadId: lead.id,
      name: lead.name,
      email: lead.email,
      phone: lead.phone,
      company: lead.company,
      status: "ACTIVE",
      totalRevenue: opts.revenue ?? 0,
      firstPurchaseAt: opts.revenue ? new Date() : null,
      lastPurchaseAt: opts.revenue ? new Date() : null,
    },
    update: {
      status: "ACTIVE",
      ...(opts.revenue ? { totalRevenue: { increment: opts.revenue }, lastPurchaseAt: new Date() } : {}),
    },
  });

  await prisma.lead.update({
    where: { id: lead.id },
    data: { convertedAt: new Date(), status: "QUALIFIED", lastActivityAt: new Date() },
  });

  const deal = opts.dealValue
    ? await prisma.deal.create({
        data: {
          organizationId,
          businessBrainId: lead.businessBrainId,
          leadId: lead.id,
          customerId: customer.id,
          title: `${lead.company ? lead.company + " — " : ""}${lead.name}`,
          value: opts.dealValue,
          stage: "CLOSED_WON",
          status: "WON",
          closedAt: new Date(),
          sourceCampaign: lead.sourceCampaign ?? null,
          sourcePlatform: lead.sourcePlatform ?? null,
        },
      })
    : null;

  const revenue = opts.revenue
    ? await prisma.revenue
        .create({
          data: {
            organizationId,
            businessBrainId: lead.businessBrainId,
            customerId: customer.id,
            leadId: lead.id,
            amount: opts.revenue,
            product: opts.product ?? null,
            sourceCampaign: lead.sourceCampaign ?? null,
            sourcePlatform: lead.sourcePlatform ?? null,
            sourceKey: opts.sourceKey ?? null,
          },
        })
        .catch(() => null)
    : null;

  return { customer, deal, revenue };
}