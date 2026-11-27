import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import type { Prisma } from "@ai-marketing-os/db";
import { ServiceInputSchema } from "@ai-marketing-os/domain";
import { resolveOrganizationId } from "@/server/tenancy/org";

type Context = { params: Promise<{ id: string }> };

// GET /api/business-brain/services/:id — fetch a single service (tenant-scoped)
export async function GET(req: NextRequest, ctx: Context) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 400 });
  }

  const { id } = await ctx.params;
  const service = await prisma.service.findFirst({
    where: { id, organizationId },
  });

  if (!service) {
    return NextResponse.json({ error: "Service not found" }, { status: 404 });
  }

  return NextResponse.json({ service }, { status: 200 });
}

// PATCH /api/business-brain/services/:id — update a service (tenant-scoped)
export async function PATCH(req: NextRequest, ctx: Context) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 400 });
  }

  const { id } = await ctx.params;

  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = ServiceInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const p = parsed.data;

  const existing = await prisma.service.findFirst({
    where: { id, organizationId },
  });
  if (!existing) {
    return NextResponse.json({ error: "Service not found" }, { status: 404 });
  }

  try {
    // Build a true partial-update object: only include fields that are defined
    // (not undefined). This prevents a rename-only PATCH from wiping scalar fields.
    const data: Prisma.ServiceUpdateInput = {};
    if (p.name) data.name = p.name;
    if (typeof p.description !== "undefined") data.description = p.description || null;
    if (typeof p.price !== "undefined") data.price = p.price;
    if (typeof p.benefits !== "undefined") data.benefits = p.benefits;
    if (typeof p.targetCustomer !== "undefined") data.targetCustomer = p.targetCustomer || null;
    if (typeof p.location !== "undefined") data.location = p.location || null;
    if (typeof p.availability !== "undefined") data.availability = p.availability || null;

    const service = await prisma.service.update({
      where: { id },
      data,
    });
    return NextResponse.json({ service }, { status: 200 });
  } catch (error) {
    console.error("Update service error:", error);
    return NextResponse.json(
      { error: "An error occurred while updating the service" },
      { status: 500 },
    );
  }
}

// DELETE /api/business-brain/services/:id — delete a service (tenant-scoped)
export async function DELETE(req: NextRequest, ctx: Context) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 400 });
  }

  const { id } = await ctx.params;

  const existing = await prisma.service.findFirst({
    where: { id, organizationId },
  });
  if (!existing) {
    return NextResponse.json({ error: "Service not found" }, { status: 404 });
  }

  try {
    await prisma.service.delete({ where: { id } });
    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error) {
    console.error("Delete service error:", error);
    return NextResponse.json(
      { error: "An error occurred while deleting the service" },
      { status: 500 },
    );
  }
}
