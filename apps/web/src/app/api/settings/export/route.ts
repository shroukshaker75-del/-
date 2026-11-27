import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";

// GET /api/settings/export — "Export Workspace Telemetry": a real JSON export
// of the workspace (org, preferences, counts + id/title rows for every major
// collection). Downloads as settings-export-<slug>.json.

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, name: true, slug: true, settings: true, createdAt: true },
  });
  if (!org) {
    return NextResponse.json({ error: "ORG_NOT_FOUND" }, { status: 404 });
  }

  try {
    const [products, campaigns, mediaAssets, leads, customers, deals, strategies, socialAccounts, alerts] =
      await Promise.all([
        prisma.product.findMany({ where: { organizationId }, select: { id: true, name: true } }),
        prisma.campaign.findMany({ where: { organizationId }, select: { id: true, name: true, status: true } }),
        prisma.mediaAsset.findMany({
          where: { organizationId },
          select: { id: true, kind: true, type: true, status: true, createdAt: true },
          take: 500,
        }),
        prisma.lead.findMany({ where: { organizationId }, select: { id: true, createdAt: true }, take: 500 }),
        prisma.customer.findMany({ where: { organizationId }, select: { id: true, createdAt: true }, take: 500 }),
        prisma.deal.findMany({ where: { organizationId }, select: { id: true, createdAt: true }, take: 500 }),
        prisma.marketingStrategy.findMany({
          where: { organizationId },
          select: { id: true, status: true, createdAt: true },
          take: 100,
        }),
        prisma.socialAccount.findMany({
          where: { organizationId },
          select: { id: true, platform: true, username: true, createdAt: true },
        }),
        prisma.alert.findMany({
          where: { organizationId },
          select: { id: true, title: true, severity: true, createdAt: true },
          take: 200,
        }),
      ]);

    const payload = {
      exportedAt: new Date().toISOString(),
      organization: { id: org.id, name: org.name, slug: org.slug, createdAt: org.createdAt },
      preferences: org.settings ?? {},
      collections: { products, campaigns, mediaAssets, leads, customers, deals, strategies, socialAccounts, alerts },
    };
    return new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="settings-export-${org.slug}.json"`,
      },
    });
  } catch (error) {
    console.error("[settings/export] failed:", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "EXPORT_FAILED" }, { status: 500 });
  }
}
