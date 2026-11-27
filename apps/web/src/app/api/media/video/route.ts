import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import {
  MediaVideoRequestSchema,
  VIDEO_FORMAT_RULES,
  buildVideoPrompt,
  type MediaEvidence,
  type MediaVideoPromptLayers,
} from "@ai-marketing-os/domain";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { gatherContentEvidence } from "@/features/content/server/evidence";
import { enqueueMediaVideo } from "@/server/queues/media-queue";
import { InsufficientCreditsError, toCreditExhaustedResponse } from "@/server/ai/ai-gateway";
import { getCreditBalance, refundCredits, reserveCredits } from "@/server/ai/credits";
import { CREDIT_COSTS } from "@ai-marketing-os/domain";

// POST /api/media/video — request one video (asynchronous)
// Body: { type (11 catalog types), format (SHORT|LONG), brief, productName?, organizationId? }
//
// Video generation takes minutes, so the flow is: PENDING row → BullMQ queue
// → worker polls the long-running Veo operation → file + COMPLETED. HARD
// GATE: no APPROVED strategy → 409 BEFORE the row exists. If Redis is down
// the row is deleted again and the caller gets 503 MEDIA_QUEUE_UNAVAILABLE —
// no orphan PENDING rows.
//
// GET /api/media/video — the org's VIDEO assets (newest 20, ?status= filter).

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = MediaVideoRequestSchema.safeParse(rawBody);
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
      { error: "LLM_NOT_CONFIGURED", message: "AI not configured — set GEMINI_API_KEY" },
      { status: 503 },
    );
  }

  const { type, format, brief, productName } = parsed.data;

  // ─── Shared prerequisite gather: strategy gate + evidence layers ──────────
  const gathered = await gatherContentEvidence(organizationId, {
    failureCode: "VIDEO_FAILED",
  });
  if (!gathered.ok) {
    return gathered.response;
  }
  const { strategy, personas, brandBook, products } = gathered.data;

  const rules = VIDEO_FORMAT_RULES[format];

  // ─── Credit reserve ────────────────────────────────────────────────────────
  // SHORT = short video price, LONG = premium price (fixed internal table).
  // Reserved at enqueue; the worker refunds if generation itself fails, so a
  // dead Veo operation never charges the customer.
  const videoCost = format === "LONG" ? CREDIT_COSTS.premiumVideo : CREDIT_COSTS.shortVideo;
  const reservation = await reserveCredits(
    organizationId,
    "media-video",
    format === "LONG" ? "premium" : "short",
    videoCost,
  );
  if (!reservation) {
    const exhausted = toCreditExhaustedResponse(
      new InsufficientCreditsError(videoCost, (await getCreditBalance(organizationId)).balance),
    );
    if (exhausted) return exhausted;
    return NextResponse.json({ error: "INSUFFICIENT_CREDITS" }, { status: 402 });
  }

  const prompt = buildVideoPrompt({
    brain,
    brandBook: brandBook ?? undefined,
    strategy,
    personas,
    products,
    type,
    format,
    brief,
    productName,
  } satisfies MediaVideoPromptLayers);

  const evidence: MediaEvidence = {
    strategyId: strategy.id,
    brandBookId: brandBook?.id,
    personaIds: personas.map((p) => p.id),
    kind: "VIDEO",
    type,
  };

  // PENDING row first: the worker needs the row id, and the asset must exist
  // even while generation runs.
  let assetId: string;
  try {
    const row = await prisma.mediaAsset.create({
      data: {
        organizationId,
        businessBrainId: brain.id,
        strategyId: strategy.id,
        kind: "VIDEO",
        type,
        status: "PENDING",
        prompt,
        evidence: evidence as unknown as Prisma.InputJsonValue,
        meta: {
          format,
          requestedDurationSeconds: rules.durationSeconds,
        } as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
    assetId = row.id;
  } catch (error) {
    console.error(
      "[media/video] failed to create asset row:",
      error instanceof Error ? error.message : String(error),
    );
    await refundCredits(organizationId, reservation, "media-video");
    return NextResponse.json(
      { error: "VIDEO_FAILED", message: "Could not create the video record" },
      { status: 500 },
    );
  }

  // Best-effort enqueue; Redis down → delete the row, no orphan PENDING.
  const enqueued = await enqueueMediaVideo({
    assetId,
    organizationId,
    businessBrainId: brain.id,
    prompt,
    type,
    format,
    durationSeconds: rules.durationSeconds,
    aspectRatio: rules.aspectRatio,
  });

  if (!enqueued) {
    await prisma.mediaAsset.delete({ where: { id: assetId } }).catch(() => {
      // Row cleanup is best-effort; the enqueue already failed.
    });
    // Nothing ran, so the reservation comes straight back.
    await refundCredits(organizationId, reservation, "media-video");
    return NextResponse.json(
      {
        error: "MEDIA_QUEUE_UNAVAILABLE",
        message: "Video generation requires the background worker (Redis) — start Redis and the worker.",
      },
      { status: 503 },
    );
  }

  // Link the spend to the asset so the worker's failure path can refund it.
  await prisma.aiCreditLedger
    .update({ where: { id: reservation.ledgerId }, data: { referenceId: assetId } })
    .catch(() => {});

  return NextResponse.json({ assetId, status: "PENDING" }, { status: 202 });
}

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  // Optional ?status= filter (PENDING | COMPLETED | FAILED); invalid values
  // are ignored (the listing stays useful) rather than 400-ing.
  const requestedStatus = req.nextUrl.searchParams.get("status");
  const statusFilter: { status?: "PENDING" | "COMPLETED" | "FAILED" } =
    requestedStatus === "PENDING" || requestedStatus === "COMPLETED" || requestedStatus === "FAILED"
      ? { status: requestedStatus }
      : {};

  try {
    const assets = await prisma.mediaAsset.findMany({
      where: { organizationId, kind: "VIDEO", ...statusFilter },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        type: true,
        status: true,
        url: true,
        error: true,
        meta: true,
        createdAt: true,
      },
    });

    return NextResponse.json({ assets }, { status: 200 });
  } catch (error) {
    console.error(
      "[media/video] list failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "VIDEO_LIST_FAILED" }, { status: 500 });
  }
}
