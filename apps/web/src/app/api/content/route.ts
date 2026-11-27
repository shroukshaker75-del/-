import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import {
  ASSET_TYPES,
  ContentError,
  ContentRequestSchema,
  runContentAsset,
  type ContentEvidence,
  type ContentPromptLayers,
  type AssetRequestContext,
} from "@ai-marketing-os/domain";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { getMeteredGateway, toProviderErrorResponse } from "@/server/ai/ai-gateway";
import { gatherContentEvidence } from "@/features/content/server/evidence";

// POST /api/content — generate one specialized marketing asset
// Body: { type, tone, brief, productName?, publishTargets?: [{accountId, scheduledFor?}], organizationId? }
//
// Writes one piece of copy (a TikTok script, an email, a headline set…) from
// the evidence stack: Brain + APPROVED strategy (pillars/voice) + brand book
// + personas + history. HARD GATE: no APPROVED strategy → 409 — the copy
// must not be written on invented pillars. Warn-but-proceed for softer gaps
// (no brand book, no personas). Feature 19: an optional publishTargets array
// records the "Where do you want to publish?" checklist into PublishTarget
// rows atomically with the asset.
//
// GET /api/content — the org's assets (newest first, filterable by ?type=).

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = ContentRequestSchema.safeParse(rawBody);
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

  if (!hasLLMProviderConfigured()) {
    return NextResponse.json(
      { error: "LLM_NOT_CONFIGURED", message: "AI not configured — set AI_PROVIDER + its API key (e.g. OPENCODE_API_KEY or GEMINI_API_KEY)" },
      { status: 503 },
    );
  }

  const { type, tone, brief, productName, publishTargets } = parsed.data;

  // ─── Feature 19: publish-target accounts must exist, be org-owned + ACTIVE ─
  let resolvedTargets: { accountId: string; scheduledFor: Date | null }[] = [];
  if (publishTargets && publishTargets.length > 0) {
    const accountIds = publishTargets.map((t) => t.accountId);
    const accounts = await prisma.socialAccount.findMany({
      where: { id: { in: accountIds }, organizationId, status: "ACTIVE" },
      select: { id: true },
    });
    const found = new Set(accounts.map((a) => a.id));
    const missing = accountIds.filter((id) => !found.has(id));
    if (missing.length > 0) {
      return NextResponse.json(
        {
          error: "PUBLISH_TARGET_INVALID",
          message: `Unknown or inactive publish-target account(s) for this organization: ${missing.join(", ")}`,
        },
        { status: 400 },
      );
    }
    resolvedTargets = publishTargets.map((t) => ({
      accountId: t.accountId,
      scheduledFor: t.scheduledFor ? new Date(t.scheduledFor) : null,
    }));
  }

  // ─── Shared prerequisite gather: strategy gate + evidence layers ──────────
  const gathered = await gatherContentEvidence(organizationId, {
    failureCode: "CONTENT_FAILED",
  });
  if (!gathered.ok) {
    return gathered.response;
  }
  const { strategy, pillarNames, personas, brandBook, history, products, warnings } =
    gathered.data;

  const evidence: ContentEvidence = {
    strategyId: strategy.id,
    personaIds: personas.map((p) => p.id),
    brandBookId: brandBook?.id,
    tone,
    types: [type],
  };

  const layers: ContentPromptLayers = {
    brain,
    strategy,
    personas,
    brandBook: brandBook ?? undefined,
    history,
    products,
    warnings,
    brief,
    productName,
    type,
    tone,
    pillars: pillarNames,
  };

  const schemaContext: AssetRequestContext = {
    pillars: pillarNames,
    type,
    tone,
  };

  // Full tier + metering: copy quality over cost. Recorded in AiUsage like
  // every other call.
  //
  // maxTokens: one asset is a multi-section document, and the gateway's 8192
  // default leaves too little headroom — a truncated response is unterminated
  // JSON, so it costs the entire prompt and still fails.
  const gateway = getMeteredGateway({
    organizationId,
    feature: "content",
    step: "generate",
    maxTokens: 16384,
  });

  try {
    const result = await runContentAsset({
      layers,
      schemaContext,
      // Full tier first. On a quota-blocked full tier the asset degrades to
      // the lite model rather than failing entirely — a lite-tier asset beats
      // no asset, and the meter records which model actually ran.
      generateStructuredOutput: async (prompt, schema) => {
        try {
          return await gateway.generateStructuredOutput(prompt, schema);
        } catch (error) {
          if (error instanceof Error && /429|quota/i.test(error.message)) {
            console.warn(
              "[content] full tier quota exceeded — degrading to lite tier",
            );
            const liteGateway = getMeteredGateway({
              organizationId,
              feature: "content",
              step: "generate-lite-fallback",
              maxTokens: 16384,
              lite: true,
            });
            return liteGateway.generateStructuredOutput(prompt, schema);
          }
          throw error;
        }
      },
    });

    const row = await prisma.$transaction(async (tx) => {
      const asset = await tx.contentAsset.create({
        data: {
          organizationId,
          businessBrainId: brain.id,
          strategyId: strategy.id,
          type: result.asset.type,
          tone: result.asset.tone,
          hook: result.asset.hook,
          body: result.asset.body,
          why: result.asset.why,
          pillar: result.asset.pillar,
          meta: (result.asset.meta ?? undefined) as unknown as Prisma.InputJsonValue,
          status: "DRAFT",
          evidence: evidence as unknown as Prisma.InputJsonValue,
        },
        select: { id: true },
      });

      // Feature 19: persist the publish checklist atomically with the asset.
      if (resolvedTargets.length > 0) {
        await tx.publishTarget.createMany({
          data: resolvedTargets.map((target) => ({
            organizationId,
            businessBrainId: brain.id,
            contentAssetId: asset.id,
            socialAccountId: target.accountId,
            status: target.scheduledFor ? "SCHEDULED" : "QUEUED",
            scheduledFor: target.scheduledFor,
          })),
        });
      }

      return asset.id;
    });

    return NextResponse.json(
      {
        assetId: row,
        asset: result.asset,
        warnings: result.warnings,
        evidence,
      },
      { status: 200 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Content generation failed";
    if (!(error instanceof ContentError)) {
      console.error("[content] generation failed:", message);
    }
    return toProviderErrorResponse(error, {
      code: "CONTENT_FAILED",
      fallbackMessage: "Content generation failed",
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

  // Optional ?type= filter — validated against the catalog; invalid values
  // are ignored (the listing stays useful) rather than 400-ing.
  const requestedType = req.nextUrl.searchParams.get("type");
  const typeFilter =
    requestedType && (ASSET_TYPES as readonly string[]).includes(requestedType)
      ? { type: requestedType }
      : {};

  try {
    const assets = await prisma.contentAsset.findMany({
      where: { organizationId, ...typeFilter },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: {
        publishTargets: {
          include: {
            socialAccount: {
              select: {
                id: true,
                platform: true,
                username: true,
                displayName: true,
                status: true,
              },
            },
            campaign: {
              select: { id: true, name: true },
            },
          },
          orderBy: { createdAt: "asc" },
        },
      },
    });

    return NextResponse.json({ assets }, { status: 200 });
  } catch (error) {
    console.error(
      "[content] list failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "CONTENT_LIST_FAILED" }, { status: 500 });
  }
}
