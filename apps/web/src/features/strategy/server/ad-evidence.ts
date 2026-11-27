import { prisma } from "@ai-marketing-os/db";
import type { AdMetricRowWithDate, CampaignEvidence } from "@ai-marketing-os/domain";

// ─── Feature 40 + 45: campaign performance + anomaly evidence ────────────────

export async function collectCampaignEvidence(organizationId: string): Promise<CampaignEvidence[]> {
  const campaigns = await prisma.adCampaign.findMany({
    where: { organizationId },
    orderBy: { createdAt: "asc" },
    include: { dailyMetrics: { orderBy: { forDate: "asc" } } },
  });
  return campaigns.map((c) => ({
    id: c.id,
    name: c.name,
    platform: c.platform,
    status: c.status,
    dailies: c.dailyMetrics.map((d): AdMetricRowWithDate => ({
      date: d.forDate,
      spend: d.spend,
      impressions: d.impressions,
      reach: d.reach,
      clicks: d.clicks,
      leads: d.leads,
      conversions: d.conversions,
      revenue: d.revenue,
      frequency: d.frequency,
    })),
  }));
}
