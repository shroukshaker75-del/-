import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { enqueueReview } from "@/server/queues/publishing-queue";

// POST /api/content/:id/review — enqueue the AI review gate (Feature 20)
//
// Async by design: the worker scores the draft and persists
// `ContentAsset.review` + flips status → IN_REVIEW. Only DRAFT/IN_REVIEW
// assets can (re)review; a scheduled/published asset is frozen.

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  const asset = await prisma.contentAsset.findFirst({
    where: { id, organizationId },
    select: { id: true, status: true },
  });
  if (!asset) {
    return NextResponse.json({ error: "Asset not found" }, { status: 404 });
  }
  if (asset.status !== "DRAFT" && asset.status !== "IN_REVIEW") {
    return NextResponse.json(
      { error: "ASSET_NOT_REVIEWABLE", message: `Only a DRAFT or IN_REVIEW asset can be reviewed (found ${asset.status}).` },
      { status: 409 },
    );
  }

  const enqueued = await enqueueReview({ contentAssetId: asset.id, organizationId });
  if (!enqueued) {
    return NextResponse.json(
      { error: "QUEUE_UNAVAILABLE", message: "Redis is not configured — the review could not be queued." },
      { status: 503 },
    );
  }

  return NextResponse.json(
    { status: "QUEUED", assetId: asset.id },
    { status: 202 },
  );
}