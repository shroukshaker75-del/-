import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import {
  BrandingError,
  BrandNameRequestSchema,
  runBrandNames,
  type BrandingEvidence,
} from "@ai-marketing-os/domain";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { getMeteredGateway, toProviderErrorResponse } from "@/server/ai/ai-gateway";
import { findFreshGeneration } from "@/server/ai/llm-cache";

// POST /api/branding/names â€” generate brand name ideas
// Body: { target?: "business"|"product"|"service", description?, count? }
// For a new product/service the user may not have any brand assets yet â€”
// description + brain context are all the evidence available, and that's fine.
//
// GET /api/branding/names â€” latest name ideas (drafts first for review).

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = BrandNameRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  // Product/service names need to describe WHAT is being named.
  if (parsed.data.target !== "business" && !parsed.data.description?.trim()) {
    return NextResponse.json(
      { error: "A description is required when naming a product or service" },
      { status: 400 },
    );
  }

  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();

  // Cache hit: names are derived from the brain, the approved positioning and
  // the description, so they are a pure function of that evidence. Scoped by
  // `target` because product names are not business names, and gated on
  // `required: count` so a stored 4-name run can never answer a request for
  // 12 — that would read as a short list, not as a cache hit.
  const fresh = await findFreshGeneration(
    (windowStart) =>
      prisma.brandNameIdea.findMany({
        where: {
          organizationId,
          target: parsed.data.target,
          status: "DRAFT",
          createdAt: { gte: windowStart },
        },
        orderBy: { createdAt: "desc" },
        take: Math.max(parsed.data.count, 12),
      }),
    { required: parsed.data.count },
  );
  if (fresh) {
    const ideas = fresh.map((row) => ({
      name: row.name,
      meaning: row.meaning,
      positioning: row.positioning,
      domainSuggestions: row.domainSuggestions,
      socialHandleSuggestions: row.socialHandleSuggestions,
    }));
    return NextResponse.json(
      { created: 0, ideas, cached: true, cachedAt: fresh[0]?.createdAt ?? null },
      { status: 200 },
    );
  }

  if (!hasLLMProviderConfigured()) {
    return NextResponse.json(
      { error: "LLM_NOT_CONFIGURED", message: "AI not configured â€” set GEMINI_API_KEY" },
      { status: 503 },
    );
  }

  // Lite tier + metering: structured JSON naming suggestions are a cheap-model task.
  const gateway = getMeteredGateway({
    organizationId,
    feature: "branding/names",
    step: `generate/${parsed.data.target}`,
    lite: true,
  });

  // Names should support the approved positioning when one exists.
  const positioning = await prisma.positioning.findFirst({
    where: { organizationId, status: "APPROVED" },
    orderBy: { approvedAt: "desc" },
    select: { id: true, uvp: true, statement: true, taglines: true },
  });

  const evidence: BrandingEvidence = {
    brainFacts: [brain.businessName, brain.industry, parsed.data.description ?? ""].filter(
      (fact) => fact.trim().length > 0,
    ),
    positioningId: positioning?.id,
  };

  try {
    const names = await runBrandNames({
      target: parsed.data.target,
      count: parsed.data.count,
      description: parsed.data.description,
      brain,
      positioning,
      generateStructuredOutput: (prompt, schema) =>
        gateway.generateStructuredOutput(prompt, schema),
    });

    // One DRAFT row per idea: the user reviews and approves exactly one.
    const created = await prisma.brandNameIdea.createMany({
      data: names.map((idea) => ({
        organizationId,
        businessBrainId: brain.id,
        target: parsed.data.target,
        name: idea.name,
        meaning: idea.meaning,
        positioning: idea.positioning,
        domainSuggestions: idea.domainSuggestions as unknown as Prisma.InputJsonValue,
        socialHandleSuggestions: idea.socialHandleSuggestions as unknown as Prisma.InputJsonValue,
        evidence: evidence as unknown as Prisma.InputJsonValue,
        status: "DRAFT" as const,
      })),
    });

    return NextResponse.json(
      { created: created.count, ideas: names, evidence, cached: false },
      { status: 200 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Brand name generation failed";
    if (!(error instanceof BrandingError)) {
      console.error("[branding] name generation failed:", message);
    }
    return toProviderErrorResponse(error, {
      code: "BRANDING_FAILED",
      fallbackMessage: "Brand name generation failed",
    });
  }
}

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  const ideas = await prisma.brandNameIdea.findMany({
    where: { organizationId },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 24,
    select: {
      id: true,
      status: true,
      target: true,
      name: true,
      meaning: true,
      positioning: true,
      domainSuggestions: true,
      socialHandleSuggestions: true,
      approvedAt: true,
      createdAt: true,
    },
  });

  return NextResponse.json({ ideas }, { status: 200 });
}
