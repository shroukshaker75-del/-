import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { ProductInputSchema } from "@ai-marketing-os/domain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import {
  getBusinessBrain,
  brainMissingResponse,
  missingBrainProductNames,
} from "@/features/business-brain/server/brain";

// GET /api/business-brain/products — list products by org
//
// Also returns `onboardingNames`: names typed during onboarding that have no
// catalog row yet, so the page can offer a one-click import instead of making
// the user retype them. Computed here so the client never has to know how the
// two stores relate.
export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 400 });
  }

  const products = await prisma.product.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
  });

  const brain = await getBusinessBrain(organizationId);
  const onboardingNames = brain
    ? missingBrainProductNames(
        brain.productsServices,
        products.map((p) => p.name),
      )
    : [];

  return NextResponse.json({ products, onboardingNames }, { status: 200 });
}

// POST /api/business-brain/products — create a product
export async function POST(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 400 });
  }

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

  const data = parsed.data;

  // Scope to the org's business brain
  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();

  try {
    const product = await prisma.product.create({
      data: {
        organizationId,
        businessBrainId: brain.id,
        name: data.name,
        description: data.description || null,
        price: data.price ?? null,
        cost: data.cost ?? null,
        margin: data.margin ?? null,
        features: data.features ?? undefined,
        benefits: data.benefits ?? undefined,
        targetCustomer: data.targetCustomer || null,
        images: data.images ?? undefined,
        videos: data.videos ?? undefined,
      },
    });
    return NextResponse.json({ product }, { status: 201 });
  } catch (error) {
    console.error("Create product error:", error);
    return NextResponse.json(
      { error: "An error occurred while creating the product" },
      { status: 500 },
    );
  }
}
