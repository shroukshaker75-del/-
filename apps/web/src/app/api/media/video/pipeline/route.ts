import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import {
  VideoProjectRequestSchema,
  HOOK_KEYS,
  MANDATED_HOOK_TYPES,
} from "@ai-marketing-os/domain";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { gatherContentEvidence } from "@/features/content/server/evidence";
import { enqueueVideoPipeline } from "@/server/queues/pipeline-queue";

// POST /api/media/video/pipeline — start a Script → Video pipeline project
// Body: { name, brief, format (SHORT|LONG), videoType, organizationId? }
//
// One project = 4 hook variants (a emotional, b curiosity, c controversial,
// d educational) with full scripts, then per-variant scene plans, then a Veo
// render each via the media-video queue. The async work lives on the BullMQ
// worker; this route persists the project + 4 variant rows and enqueues.
// HARD GATE like media/video: no APPROVED strategy → 409 before any row.
//
// GET /api/media/video/pipeline — the org's projects (newest 20).

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = VideoProjectRequestSchema.safeParse(rawBody);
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

  // ─── Shared prerequisite gather: strategy gate + evidence layers (F16 needs
  // the APPROVED strategy's pillars for the hook-plan membership rule). ─────
  const gathered = await gatherContentEvidence(organizationId, {
    failureCode: "PIPELINE_FAILED",
  });
  if (!gathered.ok) {
    return gathered.response;
  }
  const { strategy } = gathered.data;

  const { name, brief, format, videoType } = parsed.data;

  // PENDING project + 4 variant rows first: the worker joins on these and the
  // project must exist even while the (multi-stage) pipeline runs.
  let projectId: string;
  try {
    const project = await prisma.videoProject.create({
      data: {
        organizationId,
        businessBrainId: brain.id,
        strategyId: strategy.id,
        name,
        brief,
        format,
        videoType,
        status: "PENDING",
        variants: {
          create: HOOK_KEYS.map((key) => ({
            key,
            hookType: MANDATED_HOOK_TYPES[key],
            hook: "",
            scriptBody: "",
            status: "PENDING",
          })),
        },
      },
      select: { id: true },
    });
    projectId = project.id;
  } catch (error) {
    console.error(
      "[media/video/pipeline] failed to create project:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      { error: "PIPELINE_FAILED", message: "Could not create the video project" },
      { status: 500 },
    );
  }

  // Best-effort enqueue; Redis down → delete the project, no orphan PENDING.
  const enqueued = await enqueueVideoPipeline({ projectId, organizationId });
  if (!enqueued) {
    await prisma.videoProject.delete({ where: { id: projectId } }).catch(() => {
      // Row cleanup is best-effort; the enqueue already failed.
    });
    return NextResponse.json(
      {
        error: "MEDIA_QUEUE_UNAVAILABLE",
        message: "Video pipelines require the background worker (Redis) — start Redis and the worker.",
      },
      { status: 503 },
    );
  }

  return NextResponse.json(
    { projectId, status: "PENDING", variants: HOOK_KEYS },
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
    const projects = await prisma.videoProject.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        name: true,
        brief: true,
        format: true,
        videoType: true,
        status: true,
        error: true,
        createdAt: true,
        variants: {
          select: {
            key: true,
            hookType: true,
            status: true,
            error: true,
            mediaAsset: {
              select: {
                id: true,
                url: true,
                status: true,
                error: true,
              },
            },
          },
        },
      },
    });

    return NextResponse.json({ projects }, { status: 200 });
  } catch (error) {
    console.error(
      "[media/video/pipeline] list failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "PIPELINE_LIST_FAILED" }, { status: 500 });
  }
}