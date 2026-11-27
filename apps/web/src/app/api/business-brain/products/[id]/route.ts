import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import type { Prisma } from "@ai-marketing-os/db";
import { ProductInputSchema } from "@ai-marketing-os/domain";
import { resolveOrganizationId } from "@/server/tenancy/org";

type Context = { params: Promise<{ id: string }> };

// GET /api/business-brain/products/:id — fetch a single product (tenant-scoped)
export async function GET(req: NextRequest, ctx: Context) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 400 });
  }

  const { id } = await ctx.params;
  const product = await prisma.product.findFirst({
    where: { id, organizationId },
  });

  if (!product) {
    return NextResponse.json({ error: "Product not found" }, { status: 404 });
  }

  return NextResponse.json({ product }, { status: 200 });
}

// PATCH /api/business-brain/products/:id — update a product (tenant-scoped)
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

  const parsed = ProductInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const p = parsed.data;

  // Ensure the product belongs to this org before updating
  const existing = await prisma.product.findFirst({
    where: { id, organizationId },
  });
  if (!existing) {
    return NextResponse.json({ error: "Product not found" }, { status: 404 });
  }

  try {
    // Build a true partial-update object: only include fields that are defined
    // (not undefined). This prevents a rename-only PATCH from wiping scalar fields.
    const data: Prisma.ProductUpdateInput = {};
    if (p.name) data.name = p.name;
    if (typeof p.description !== "undefined") data.description = p.description || null;
    if (typeof p.price !== "undefined") data.price = p.price;
    if (typeof p.cost !== "undefined") data.cost = p.cost;
    if (typeof p.margin !== "undefined") data.margin = p.margin;
    if (typeof p.features !== "undefined") data.features = p.features;
    if (typeof p.benefits !== "undefined") data.benefits = p.benefits;
    if (typeof p.targetCustomer !== "undefined") data.targetCustomer = p.targetCustomer || null;
    if (typeof p.images !== "undefined") data.images = p.images;
    if (typeof p.videos !== "undefined") data.videos = p.videos;

    const product = await prisma.product.update({
      where: { id },
      data,
    });
    return NextResponse.json({ product }, { status: 200 });
  } catch (error) {
    console.error("Update product error:", error);
    return NextResponse.json(
      { error: "An error occurred while updating the product" },
      { status: 500 },
    );
  }
}

// DELETE /api/business-brain/products/:id — delete a product (tenant-scoped)
export async function DELETE(req: NextRequest, ctx: Context) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 400 });
  }

  const { id } = await ctx.params;

  const existing = await prisma.product.findFirst({
    where: { id, organizationId },
  });
  if (!existing) {
    return NextResponse.json({ error: "Product not found" }, { status: 404 });
  }

  try {
    await prisma.product.delete({ where: { id } });
    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error) {
    console.error("Delete product error:", error);
    return NextResponse.json(
      { error: "An error occurred while deleting the product" },
      { status: 500 },
    );
  }
}
