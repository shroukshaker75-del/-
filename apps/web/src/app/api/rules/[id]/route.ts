import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { z } from "zod";
import { resolveOrganizationId } from "@/server/tenancy/org";

const PatchSchema = z.object({
  type: z.enum(["FORBID", "REQUIRE"]).optional(),
  category: z.enum(["DISCOUNT", "COMPETITOR", "POLITICAL", "MEDICAL", "WORD", "CTA", "LOGO", "CLAIM", "OTHER"]).optional(),
  value: z.string().min(1).max(500).optional(),
  description: z.string().max(500).optional().nullable(),
  enabled: z.boolean().optional(),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const { id } = await params;
  const existing = await prisma.marketingRule.findFirst({ where: { id, organizationId } });
  if (!existing) {
    return NextResponse.json({ error: "Rule not found" }, { status: 404 });
  }
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = PatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }
  const d = parsed.data;
  const rule = await prisma.marketingRule.update({
    where: { id },
    data: {
      ...(d.type !== undefined ? { type: d.type } : {}),
      ...(d.category !== undefined ? { category: d.category } : {}),
      ...(d.value !== undefined ? { value: d.value } : {}),
      ...(d.description !== undefined ? { description: d.description } : {}),
      ...(d.enabled !== undefined ? { enabled: d.enabled } : {}),
    },
  });
  return NextResponse.json({ rule });
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const { id } = await params;
  const existing = await prisma.marketingRule.findFirst({ where: { id, organizationId } });
  if (!existing) {
    return NextResponse.json({ error: "Rule not found" }, { status: 404 });
  }
  await prisma.marketingRule.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}