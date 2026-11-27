import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import { resolveOrganizationId } from "@/server/tenancy/org";

// GET /api/content-calendar/readiness — what the next calendar generation will
// actually be built from. Lets the UI tell the user BEFORE they generate
// whether the plan will rest on their real data or on thin fallbacks.
//
// Returns per-source status plus the approved strategy identity (id, pillars,
// channels) so the page can show "this calendar will map onto THESE pillars".
export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  const brain = await prisma.businessBrain.findFirst({
    where: { organizationId },
    select: {
      id: true,
      businessName: true,
      industry: true,
      city: true,
      country: true,
      businessDescription: true,
      onboardingCompletedAt: true,
    },
  });

  const [productCount, serviceCount, audienceCount] = brain
    ? await Promise.all([
        prisma.product.count({ where: { businessBrainId: brain.id } }),
        prisma.service.count({ where: { businessBrainId: brain.id } }),
        prisma.audience.count({ where: { businessBrainId: brain.id } }),
      ])
    : [0, 0, 0];

  const strategy = await prisma.marketingStrategy.findFirst({
    where: { organizationId, status: "APPROVED" },
    orderBy: { approvedAt: "desc" },
    select: {
      id: true,
      objective: true,
      channels: true,
      contentPillars: true,
      approvedAt: true,
    },
  });

  const [personaCount, brandBook, historyCount] = await Promise.all([
    prisma.customerPersona.count({ where: { organizationId, status: "COMPLETED" } }),
    prisma.brandBook.findFirst({
      where: { organizationId, status: "APPROVED" },
      orderBy: { approvedAt: "desc" },
      select: { id: true, approvedAt: true },
    }),
    prisma.marketingHistory.count({ where: { organizationId } }),
  ]);

  return NextResponse.json({
    organizationId,
    llmConfigured: hasLLMProviderConfigured(),
    brain: brain
      ? {
          ok: true,
          businessName: brain.businessName,
          industry: brain.industry,
          place: [brain.city, brain.country].filter(Boolean).join(", "),
          hasDescription: !!brain.businessDescription,
          onboardingCompleted: !!brain.onboardingCompletedAt,
          products: productCount,
          services: serviceCount,
          audiences: audienceCount,
        }
      : { ok: false },
    strategy: strategy
      ? {
          ok: true,
          id: strategy.id,
          objective: strategy.objective,
          pillars: strategy.contentPillars,
          channels: strategy.channels,
          approvedAt: strategy.approvedAt,
        }
      : { ok: false },
    personas: { ok: personaCount > 0, count: personaCount },
    brandBook: brandBook ? { ok: true, id: brandBook.id, approvedAt: brandBook.approvedAt } : { ok: false },
    history: { ok: historyCount > 0, count: historyCount },
  });
}
