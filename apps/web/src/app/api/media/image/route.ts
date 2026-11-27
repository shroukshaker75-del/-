import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@ai-marketing-os/db";
import {
  DEFAULT_IMAGE_MODELS,
  DEFAULT_IMAGE_PROVIDER,
  hasImageProviderConfigured,
  imageProviderKeyEnv,
  getImageGateway,
} from "@ai-marketing-os/ai";
import {
  IMAGE_TYPES,
  IMAGE_TYPE_SIZES,
  MediaImageRequestSchema,
  buildRenderPrompt,
  writeMediaFile,
  type MediaEvidence,
  type MediaPromptLayers,
} from "@ai-marketing-os/domain";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { InsufficientCreditsError, toProviderErrorResponse } from "@/server/ai/ai-gateway";
import { getCreditBalance, refundCredits, reserveCredits } from "@/server/ai/credits";
import { CREDIT_COSTS } from "@ai-marketing-os/domain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { gatherContentEvidence } from "@/features/content/server/evidence";
import { readFile } from "node:fs/promises";

// POST /api/media/image — generate one image (synchronous)
// Body: { type (15 catalog types), provider?, model?, brief?, instructions?,
//         sourceImageId?, productName?, organizationId? }
//
// Two free image backends are available:
//   - gemini       —— Google Gemini Nano Banana free tier (GEMINI_API_KEY)
//   - pollinations —— Pollinations.ai, FLUX.1 Schnell (POLLINATIONS_API_KEY)
// Product photo types are image-to-image from an uploaded reference (Gemini
// and Pollinations both accept one); social graphics render from a brief.
// Generation is gated on an approved strategy (HARD GATE: 409 without one,
// same as copy), but the model itself receives a SHORT, natural-language
// render prompt (product fidelity + scene + user instructions) — diffusion
// models follow foreground text, not long strategy documents. Generation
// runs synchronously and the bytes are written to storage + a COMPLETED
// MediaAsset row in one pass.
//
// GET /api/media/image — the org's IMAGE assets (newest 20, ?type= filter).

export const runtime = "nodejs";

/** Fire-and-forget AiUsage row (media calls carry no meaningful token counts). */
function recordImageUsage(
  organizationId: string,
  entry: { durationMs: number; success: boolean; model: string; credits?: number },
): void {
  void prisma.aiUsage
    .create({
      data: {
        organizationId,
        feature: "media-image",
        step: "generate",
        model: entry.model,
        grounded: false,
        cached: false,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        durationMs: entry.durationMs,
        success: entry.success,
        credits: entry.success ? (entry.credits ?? CREDIT_COSTS.image) : 0,
      },
    })
    .catch(() => {
      // Metering failures are swallowed by design.
    });
}

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = MediaImageRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      {
        error:
          "Organization required (x-organization-id header or organizationId in body)",
      },
      { status: 403 },
    );
  }

  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();

  const {
    type,
    provider,
    model: modelParam,
    brief,
    instructions,
    sourceImageId,
    productName,
  } = parsed.data;

  // ─── Provider gate ─────────────────────────────────────────────────────────
  // Validate BEFORE gathering evidence so a missing key / unsupported combo
  // fails fast with a config hint instead of a database round-trip.
  if (!hasImageProviderConfigured(provider)) {
    const keyEnv = imageProviderKeyEnv(provider) ?? "PROVIDER_KEY";
    return NextResponse.json(
      {
        error: "LLM_NOT_CONFIGURED",
        message: `AI not configured for images — set ${keyEnv}`,
      },
      { status: 503 },
    );
  }

  const model =
    modelParam?.trim() ||
    DEFAULT_IMAGE_MODELS[provider] ||
    DEFAULT_IMAGE_MODELS[DEFAULT_IMAGE_PROVIDER];

  // ─── Shared prerequisite gather: strategy gate + evidence layers ──────────
  const gathered = await gatherContentEvidence(organizationId, {
    failureCode: "IMAGE_FAILED",
  });
  if (!gathered.ok) {
    return gathered.response;
  }
  const { strategy, personas, brandBook, products } = gathered.data;

  // ─── Reference bytes (photo types only) ───────────────────────────────────
  let reference: { data: string; mimeType: string } | null = null;
  if (sourceImageId) {
    const source = await prisma.productImage.findFirst({
      where: { id: sourceImageId, organizationId },
      select: { filePath: true, mimeType: true },
    });
    if (!source) {
      return NextResponse.json(
        { error: "Source image not found" },
        { status: 404 },
      );
    }
    try {
      const bytes = await readFile(source.filePath);
      reference = { data: bytes.toString("base64"), mimeType: source.mimeType };
    } catch (error) {
      console.error(
        "[media/image] source file unreadable:",
        error instanceof Error ? error.message : String(error),
      );
      return NextResponse.json(
        {
          error: "Source image not found",
          message: "The source upload file is missing on disk",
        },
        { status: 404 },
      );
    }
  }

  const prompt = buildRenderPrompt({
    brain,
    brandBook: brandBook ?? undefined,
    strategy,
    personas,
    products,
    type,
    brief,
    instructions,
    productName,
  } satisfies MediaPromptLayers);

  const evidence: MediaEvidence = {
    strategyId: strategy.id,
    brandBookId: brandBook?.id,
    personaIds: personas.map((p) => p.id),
    kind: "IMAGE",
    type,
  };

  // ─── Credit reserve ────────────────────────────────────────────────────────
  // One image = fixed internal price (never provider prices). Reserved before
  // generation, refunded on failure — a provider outage must never charge.
  const reservation = await reserveCredits(organizationId, "media-image", "generate");
  if (!reservation) {
    const { balance } = await getCreditBalance(organizationId);
    return toProviderErrorResponse(new InsufficientCreditsError(CREDIT_COSTS.image, balance), {
      code: "IMAGE_FAILED",
      fallbackMessage: "Image generation failed",
    });
  }

  // Refund-once guard: the inner gateway catch refunds provider failures;
  // the outer catch refunds anything later (bad bytes, disk, DB). Exactly one
  // of them runs because the inner re-throws through a flag.
  let refunded = false;
  const refundOnce = () => {
    if (refunded) return Promise.resolve();
    refunded = true;
    return refundCredits(organizationId, reservation, "media-image");
  };

  try {
    const gateway = getImageGateway({ provider, model });
    const started = Date.now();
    let response;
    try {
      response = await gateway.generate(prompt, {
        model,
        size: IMAGE_TYPE_SIZES[type]?.size,
        ...(reference ? { referenceImage: reference } : {}),
      });
    } catch (error) {
      recordImageUsage(organizationId, {
        durationMs: Date.now() - started,
        success: false,
        model,
      });
      await refundOnce();
      throw error;
    }

    // The gateway returns a data-URI: data:<mime>;base64,<payload>
    const match = /^data:([^;]+);base64,(.+)$/s.exec(response.url);
    if (!match) {
      recordImageUsage(organizationId, { durationMs: Date.now() - started, success: false, model });
      await refundOnce();
      throw new Error("Image gateway returned no image data");
    }
    const [, contentType, payload] = match;
    const bytes = Buffer.from(payload, "base64");
    if (bytes.length === 0) {
      recordImageUsage(organizationId, { durationMs: Date.now() - started, success: false, model });
      await refundOnce();
      throw new Error("Image generation returned empty bytes");
    }
    const ext =
      contentType === "image/png"
        ? "png"
        : contentType === "image/webp"
          ? "webp"
          : "jpg";

    const mediaId = crypto.randomUUID();
    const { filePath, url } = await writeMediaFile(
      organizationId,
      mediaId,
      ext,
      bytes,
    );

    const row = await prisma.mediaAsset.create({
      data: {
        // Persist the same id that keys the file on disk + the streaming URL,
        // so /api/media/file/:id resolves this row.
        id: mediaId,
        organizationId,
        businessBrainId: brain.id,
        strategyId: strategy.id,
        kind: "IMAGE",
        type,
        status: "COMPLETED",
        prompt,
        sourceImageId: sourceImageId ?? null,
        url,
        filePath,
        evidence: evidence as unknown as Prisma.InputJsonValue,
        meta: {
          provider,
          model,
          contentType,
        } as unknown as Prisma.InputJsonValue,
      },
      select: { id: true, url: true },
    });

    recordImageUsage(organizationId, {
      durationMs: Date.now() - started,
      success: true,
      model,
      credits: reservation.cost,
    });

    return NextResponse.json(
      { assetId: row.id, url: row.url, status: "COMPLETED" },
      { status: 200 },
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Image generation failed";
    console.error("[media/image] generation failed:", message);
    // Disk/DB failures after a good render also refund — the customer got nothing.
    // (Gateway/byte failures already refunded + recorded above; the flag skips them.)
    if (!refunded) {
      await refundOnce();
      recordImageUsage(organizationId, { durationMs: 0, success: false, model });
    }
    return toProviderErrorResponse(error, {
      code: "IMAGE_FAILED",
      fallbackMessage: "Image generation failed",
    });
  }
}

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      {
        error:
          "Organization required (x-organization-id header or organizationId in body)",
      },
      { status: 403 },
    );
  }

  // Optional ?type= filter — validated against the catalog; invalid values
  // are ignored (the listing stays useful) rather than 400-ing.
  const requestedType = req.nextUrl.searchParams.get("type");
  const typeFilter =
    requestedType && (IMAGE_TYPES as readonly string[]).includes(requestedType)
      ? { type: requestedType }
      : {};

  try {
    const assets = await prisma.mediaAsset.findMany({
      where: { organizationId, kind: "IMAGE", ...typeFilter },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        type: true,
        status: true,
        url: true,
        prompt: true,
        sourceImageId: true,
        error: true,
        meta: true,
        createdAt: true,
      },
    });

    return NextResponse.json({ assets }, { status: 200 });
  } catch (error) {
    console.error(
      "[media/image] list failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "IMAGE_LIST_FAILED" }, { status: 500 });
  }
}
