import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import {
  BrandBookRequestSchema,
  BrandingError,
  runBrandBook,
  type BrandingEvidence,
} from "@ai-marketing-os/domain";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { getMeteredGateway, toProviderErrorResponse } from "@/server/ai/ai-gateway";
import { findFreshGeneration } from "@/server/ai/llm-cache";

// POST /api/branding/book â€” generate the complete brand book
// GET  /api/branding/book â€” latest brand books (approved first)

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = BrandBookRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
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

  // Cache hit: the book is derived from the brain plus the approved
  // positioning, so a re-request inside the window serves the stored DRAFT
  // (~780 input tokens plus output saved per hit). The `cached` flag lets the
  // UI say where it came from instead of implying a fresh design run.
  const fresh = await findFreshGeneration(
    (windowStart) =>
      prisma.brandBook.findMany({
        where: { organizationId, status: "DRAFT", createdAt: { gte: windowStart } },
        orderBy: { createdAt: "desc" },
        take: 1,
      }),
  );
  if (fresh) {
    const { id, createdAt, approvedAt: _approvedAt, evidence: _evidence, status: _status, businessBrainId: _businessBrainId, organizationId: _org, ...book } =
      fresh[0];
    return NextResponse.json(
      { bookId: id, book, cached: true, cachedAt: createdAt },
      { status: 200 },
    );
  }

  if (!hasLLMProviderConfigured()) {
    return NextResponse.json(
      { error: "LLM_NOT_CONFIGURED", message: "AI not configured â€” set GEMINI_API_KEY" },
      { status: 503 },
    );
  }

  // Lite tier + metering: the book is structured JSON (concepts/palette/fonts);
  // image-based logos will need the full tier later, text concepts do not.
  const gateway = getMeteredGateway({
    organizationId,
    feature: "branding/book",
    step: "generate",
    lite: true,
  });

  // The book must express the approved positioning when one exists.
  const positioning = await prisma.positioning.findFirst({
    where: { organizationId, status: "APPROVED" },
    orderBy: { approvedAt: "desc" },
    select: { id: true, uvp: true, statement: true, taglines: true },
  });

  const brainWithBrand = await prisma.businessBrain.findFirst({
    where: { organizationId },
    include: {
      brands: { select: { brandName: true, tone: true, voice: true, tagline: true } },
    },
  });

  const evidence: BrandingEvidence = {
    brainFacts: [brain.businessName, brain.industry, brain.businessDescription ?? ""].filter(
      (fact) => fact.trim().length > 0,
    ),
    positioningId: positioning?.id,
  };

  try {
    const book = await runBrandBook({
      brain: brainWithBrand,
      positioning,
      generateStructuredOutput: (prompt, schema) =>
        gateway.generateStructuredOutput(prompt, schema),
    });

    const row = await prisma.brandBook.create({
      data: {
        organizationId,
        businessBrainId: brain.id,
        status: "DRAFT",
        logoConcepts: book.logoConcepts as unknown as Prisma.InputJsonValue,
        colorPalette: book.colorPalette as unknown as Prisma.InputJsonValue,
        typography: book.typography as unknown as Prisma.InputJsonValue,
        visualDirection: book.visualDirection,
        photographyStyle: book.photographyStyle,
        iconStyle: book.iconStyle,
        graphicStyle: book.graphicStyle,
        voice: book.voice,
        tone: book.tone,
        dos: book.dos as unknown as Prisma.InputJsonValue,
        donts: book.donts as unknown as Prisma.InputJsonValue,
        imagery: book.imagery,
        layouts: book.layouts,
        messaging: book.messaging,
        evidence: evidence as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });

    return NextResponse.json(
      { bookId: row.id, book, cached: false },
      { status: 200 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Brand book generation failed";
    if (!(error instanceof BrandingError)) {
      console.error("[branding] book generation failed:", message);
    }
    return toProviderErrorResponse(error, {
      code: "BRANDING_FAILED",
      fallbackMessage: "Brand book generation failed",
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

  const books = await prisma.brandBook.findMany({
    where: { organizationId },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 10,
    select: {
      id: true,
      status: true,
      logoConcepts: true,
      colorPalette: true,
      typography: true,
      visualDirection: true,
      photographyStyle: true,
      iconStyle: true,
      graphicStyle: true,
      voice: true,
      tone: true,
      dos: true,
      donts: true,
      imagery: true,
      layouts: true,
      messaging: true,
      approvedAt: true,
      createdAt: true,
    },
  });

  return NextResponse.json({ books }, { status: 200 });
}
