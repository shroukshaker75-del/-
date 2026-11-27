import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { describeAutofillContext } from "@ai-marketing-os/domain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";

export const runtime = "nodejs";

/**
 * GET /api/business-brain/autofill-context — how much Business Brain context the
 * AI autofill has, so a form can stop asking for input the user already gave it.
 *
 * The bar above every Business Brain form used to show "add your business
 * details" whenever the *form* was empty, which is a different question. A user
 * with a complete profile opening an empty competitor form was told to complete
 * their profile, which they had already done, and there was no action that would
 * ever make the prompt go away. This endpoint answers the real question instead.
 *
 * Selects exactly the relations `serializeBrain` reads, so the answer and the
 * prompt cannot drift apart.
 *
 * Errors: 403 no tenant / 404 brain missing. Never 5xx-by-default: a failure here
 * must degrade to "unknown", which the client treats as "keep the old prompt",
 * because a broken status check must not hide a working feature.
 */
export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }

  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();

  const rich = await prisma.businessBrain.findFirst({
    where: { organizationId },
    select: {
      businessName: true,
      industry: true,
      businessDescription: true,
      products: { select: { id: true } },
      brands: { select: { id: true } },
      audiences: { select: { id: true } },
    },
  });

  if (!rich) return brainMissingResponse();

  return NextResponse.json(describeAutofillContext(rich), { status: 200 });
}
