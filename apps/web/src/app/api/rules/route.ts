import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/lib/org";
import { getBusinessBrain, brainMissingResponse } from "@/lib/business-brain";
import { checkCompliance } from "@/lib/learning-features";
import { RuleCategorySchema, RuleCreateSchema } from "@/lib/rules-schema";

// GET /api/rules — Feature 59: marketing rules inherited by all agents.
// POST /api/rules — create a rule, or check text compliance via { check: "…" }.

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const rules = await prisma.marketingRule.findMany({
    where: { organizationId },
    orderBy: [{ enabled: "desc" }, { createdAt: "asc" }],
  });
  return NextResponse.json({ rules });
}

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }

  // Compliance check — detect `{ check: "some text" }` shape.
  if (
    typeof rawBody === "object" &&
    rawBody !== null &&
    "check" in rawBody &&
    typeof (rawBody as Record<string, unknown>).check === "string"
  ) {
    const checkStr = String((rawBody as Record<string, unknown>).check);
    if (checkStr.length >= 1 && checkStr.length <= 10000) {
      const result = await checkCompliance(organizationId, checkStr);
      return NextResponse.json(result);
    }
  }

  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();
  const parsed = RuleCreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }
  const d = parsed.data;
  const rule = await prisma.marketingRule.create({
    data: {
      organizationId,
      businessBrainId: brain.id,
      type: d.type,
      category: d.category ?? "OTHER",
      value: d.value,
      description: d.description || null,
      enabled: d.enabled ?? true,
    },
  });
  return NextResponse.json({ rule }, { status: 201 });
}