import { prisma } from "@ai-marketing-os/db";
import { calculateBusinessBrainCompleteness } from "@ai-marketing-os/domain";
import { getServerOrgId } from "@/server/tenancy/org-server";

export interface CompletenessData {
  score: number;
  missingItems: string[];
}

/**
 * Server-side helper: loads the org's BusinessBrain with its related entity ids
 * and computes the deterministic completeness score. Does NOT write a snapshot
 * (the API route owns persistence); this is for rendering only.
 */
export async function getCompletenessForOrg(): Promise<CompletenessData | null> {
  const organizationId = await getServerOrgId();
  if (!organizationId) return null;

  try {
    const brain = await prisma.businessBrain.findFirst({
      where: { organizationId },
      select: {
        businessName: true,
        industry: true,
        country: true,
        city: true,
        websiteUrl: true,
        businessDescription: true,
        contactInfo: true,
        products: { select: { id: true } },
        services: { select: { id: true } },
        audiences: {
          select: {
            id: true,
            interests: true,
            ageMin: true,
            ageMax: true,
            locations: true,
          },
        },
        brands: {
          select: {
            id: true,
            brandName: true,
            colors: true,
            tone: true,
            voice: true,
          },
        },
        competitors: { select: { id: true } },
        marketingHistory: { select: { id: true } },
      },
    });

    if (!brain) return null;

    const result = calculateBusinessBrainCompleteness({
      businessName: brain.businessName,
      industry: brain.industry,
      country: brain.country,
      city: brain.city,
      websiteUrl: brain.websiteUrl,
      businessDescription: brain.businessDescription,
      contactInfo: brain.contactInfo,
      productIds: brain.products.map((p) => p.id),
      serviceIds: brain.services.map((s) => s.id),
      audienceIds: brain.audiences.map((a) => a.id),
      audiences: brain.audiences.map((a) => ({
        interests: a.interests,
        ageMin: a.ageMin,
        ageMax: a.ageMax,
        locations: a.locations,
      })),
      brandIds: brain.brands.map((b) => b.id),
      brands: brain.brands.map((b) => ({
        brandName: b.brandName,
        colors: b.colors,
        tone: b.tone,
        voice: b.voice,
      })),
      competitorIds: brain.competitors.map((c) => c.id),
      marketingHistoryIds: brain.marketingHistory.map((m) => m.id),
    });

    return { score: result.score, missingItems: result.missingItems };
  } catch {
    return null;
  }
}
