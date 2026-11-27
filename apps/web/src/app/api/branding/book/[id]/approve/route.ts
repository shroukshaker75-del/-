import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";

// POST /api/branding/book/:id/approve — approve a brand book
//
// Approval semantics:
// 1. The chosen draft becomes the org's single APPROVED brand book — every
//    future generated image/video/post must follow it.
// 2. Any previously APPROVED book is marked SUPERSEDED (history kept).
// 3. Identity basics sync into the Brand entity: colors (record form),
//    fonts, tone, voice — so the whole app reads one identity source.

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  const draft = await prisma.brandBook.findFirst({
    where: { id, organizationId },
    select: {
      id: true,
      status: true,
      colorPalette: true,
      typography: true,
      voice: true,
      tone: true,
    },
  });

  if (!draft) {
    return NextResponse.json({ error: "Brand book not found" }, { status: 404 });
  }
  if (draft.status !== "DRAFT") {
    return NextResponse.json(
      { error: "Only a DRAFT brand book can be approved" },
      { status: 409 },
    );
  }

  // Project the palette into the Brand entity's record-shaped colors field
  // ({"primary": "#RRGGBB", ...}) and pull the two headline fonts.
  const palette = Array.isArray(draft.colorPalette)
    ? (draft.colorPalette as Array<{ role?: unknown; hex?: unknown }>)
    : [];
  const colors: Record<string, string> = {};
  for (const swatch of palette) {
    if (
      typeof swatch.role === "string" &&
      typeof swatch.hex === "string" &&
      /^#[0-9a-fA-F]{6}$/.test(swatch.hex)
    ) {
      colors[swatch.role] = swatch.hex;
    }
  }

  const typography =
    draft.typography && typeof draft.typography === "object"
      ? (draft.typography as { headingFont?: unknown; bodyFont?: unknown })
      : {};
  const fonts: Record<string, string> = {};
  if (typeof typography.headingFont === "string" && typography.headingFont) {
    fonts.heading = typography.headingFont;
  }
  if (typeof typography.bodyFont === "string" && typography.bodyFont) {
    fonts.body = typography.bodyFont;
  }

  const approved = await prisma.$transaction(async (tx) => {
    await tx.brandBook.updateMany({
      where: { organizationId, status: "APPROVED" },
      data: { status: "SUPERSEDED" },
    });

    const row = await tx.brandBook.update({
      where: { id: draft.id },
      data: { status: "APPROVED", approvedAt: new Date() },
      select: { id: true, status: true, approvedAt: true },
    });

    const brain = await tx.businessBrain.findFirst({
      where: { organizationId },
      select: { id: true },
    });
    if (brain) {
      const brandData = {
        ...(Object.keys(colors).length > 0 ? { colors } : {}),
        ...(Object.keys(fonts).length > 0 ? { fonts } : {}),
        ...(draft.voice ? { voice: draft.voice } : {}),
        ...(draft.tone ? { tone: draft.tone } : {}),
      };
      if (Object.keys(brandData).length > 0) {
        const existingBrand = await tx.brand.findFirst({
          where: { organizationId },
          select: { id: true },
        });
        if (existingBrand) {
          await tx.brand.update({ where: { id: existingBrand.id }, data: brandData });
        } else {
          await tx.brand.create({
            data: { organizationId, businessBrainId: brain.id, ...brandData },
          });
        }
      }
    }

    return row;
  });

  return NextResponse.json({ book: approved, synced: { colors, fonts } }, { status: 200 });
}
