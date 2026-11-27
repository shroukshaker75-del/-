import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import { REPURPOSE_RECIPES, RepurposeRequestSchema } from "@ai-marketing-os/domain";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { enqueueRepurpose } from "@/server/queues/repurpose-queue";

// POST /api/media/video/repurpose — turn a COMPLETED source video into the
// full content system (summary + clip pack + channel pack).
// Body: { sourceVideoId, assetTypes? (3-12, default the 5 presets), tone? }
//
// No strategy gate (repurposing must not invent strategy — Feature 17's
// precedent). The source must already be COMPLETED (transcribed) or this
// 409s; the worker re-checks anyway.
//
// GET /api/media/video/repurpose — the org's repurpose projects (newest 20).

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = RepurposeRequestSchema.safeParse(rawBody);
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
      { error: "LLM_NOT_CONFIGURED", message: "AI not configured — set an API key" },
      { status: 503 },
    );
  }

  const source = await prisma.sourceVideo.findFirst({
    where: { id: parsed.data.sourceVideoId, organizationId },
  });
  if (!source) {
    return NextResponse.json(
      { error: "SOURCE_VIDEO_NOT_FOUND", message: "Source video not found for this organization" },
      { status: 404 },
    );
  }
  if (source.status !== "COMPLETED") {
    return NextResponse.json(
      {
        error: "SOURCE_VIDEO_INCOMPLETE",
        message: `Repurposing needs a fully transcribed video — this source is ${source.status}.`,
      },
      { status: 409 },
    );
  }

  const { tone } = parsed.data;
  // Recipe presets resolve to assetTypes + clipCount unless explicitly overridden.
  const recipe = parsed.data.recipe ? REPURPOSE_RECIPES[parsed.data.recipe] : null;
  const assetTypes = parsed.data.recipe && parsed.data.assetTypes.length === 0 && recipe
    ? [...recipe.assetTypes]
    : recipe && rawBody && typeof rawBody === "object" && !("assetTypes" in (rawBody as object))
      ? [...recipe.assetTypes]
      : parsed.data.assetTypes;
  const clipCount = rawBody && typeof rawBody === "object" && !("clipCount" in (rawBody as object)) && recipe
    ? recipe.clipCount
    : parsed.data.clipCount;
  const name = source.filename ?? source.sourceUrl ?? `Source ${source.id}`;

  let repurposeId: string;
  try {
    const project = await prisma.repurposeProject.create({
      data: {
        organizationId,
        businessBrainId: brain.id,
        sourceVideoId: source.id,
        name,
        tone,
        assetTypes: assetTypes as unknown as object,
        status: "RUNNING",
        warnings: [],
      },
      select: { id: true },
    });
    repurposeId = project.id;
  } catch (error) {
    console.error(
      "[media/video/repurpose] failed to create project:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      { error: "REPURPOSE_FAILED", message: "Could not create the repurpose project" },
      { status: 500 },
    );
  }

  // Best-effort enqueue; Redis down → delete the project, no orphan RUNNING.
  const enqueued = await enqueueRepurpose({ repurposeId, organizationId, clipCount });
  if (!enqueued) {
    await prisma.repurposeProject.delete({ where: { id: repurposeId } }).catch(() => {});
    return NextResponse.json(
      {
        error: "MEDIA_QUEUE_UNAVAILABLE",
        message: "Repurposing requires the background worker (Redis) — start Redis and the worker.",
      },
      { status: 503 },
    );
  }

  return NextResponse.json(
    { repurposeId, status: "RUNNING", assetTypes, tone, clipCount },
    { status: 202 },
  );
}

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  try {
    const projects = await prisma.repurposeProject.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        name: true,
        tone: true,
        assetTypes: true,
        status: true,
        error: true,
        batchId: true,
        createdAt: true,
        sourceVideo: {
          select: {
            id: true,
            kind: true,
            filename: true,
            sourceUrl: true,
            durationMs: true,
            status: true,
          },
        },
      },
    });

    return NextResponse.json({ projects }, { status: 200 });
  } catch (error) {
    console.error(
      "[media/video/repurpose] list failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "REPURPOSE_LIST_FAILED" }, { status: 500 });
  }
}