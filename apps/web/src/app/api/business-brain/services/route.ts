import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { ServiceInputSchema } from "@ai-marketing-os/domain";
import { resolveOrganizationId, orgErrorResponse, OrgAccessError, resolveOrgContext } from "@/server/tenancy/org";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { describeError, toErrorBody } from "@/shared/errors/guidance";

/**
 * A 400 that the UI can act on. Returns the shared contract (code + guidance)
 * instead of a bare "Validation failed" sentence, and carries the per-field
 * messages from Zod so the form can highlight the exact input at fault.
 */
function validationFailedResponse(issues: unknown) {
  const fieldErrors =
    issues && typeof issues === "object" ? (issues as Record<string, unknown>) : {};
  return NextResponse.json(
    {
      ...toErrorBody(
        describeError(
          "VALIDATION_FAILED",
          "Some of the service details were not accepted.",
          { status: 400 },
        ),
      ),
      issues: fieldErrors,
    },
    { status: 400 },
  );
}

// GET /api/business-brain/services — list services by org
export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 400 });
  }

  const services = await prisma.service.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json({ services }, { status: 200 });
}

// POST /api/business-brain/services — create a service
export async function POST(req: NextRequest) {
  // Distinguish "no workspace" from "no brain" — a client that swallows this
  // used to leave the user with no idea why nothing was saved.
  let organizationId: string;
  try {
    ({ organizationId } = await resolveOrgContext(req));
  } catch (error) {
    if (error instanceof OrgAccessError) return orgErrorResponse(error);
    throw error;
  }

  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = ServiceInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return validationFailedResponse(parsed.error.flatten());
  }

  const data = parsed.data;

  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();

  try {
    const service = await prisma.service.create({
      data: {
        organizationId,
        businessBrainId: brain.id,
        name: data.name,
        description: data.description || null,
        price: data.price ?? null,
        benefits: data.benefits ?? undefined,
        targetCustomer: data.targetCustomer || null,
        location: data.location || null,
        availability: data.availability || null,
      },
    });
    return NextResponse.json({ service }, { status: 201 });
  } catch (error) {
    console.error("Create service error:", error);
    return NextResponse.json(
      {
        ...toErrorBody(
          describeError(
            "INTERNAL_ERROR",
            "The service could not be saved.",
            { status: 500 },
          ),
        ),
      },
      { status: 500 },
    );
  }
}
