import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { PublishTargetsRequestSchema } from "@ai-marketing-os/domain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { requirePublishableAccountIds } from "@/features/publishing/server/accounts";

// POST /api/content/[id]/publish-targets — set the "Where do you want to
// publish?" checklist for an existing asset (Feature 19). Upserts one
// PublishTarget row per account; targets for accounts no longer in the list
// are removed. Publishing execution itself is a later feature — this only
// records where the content is slated to go.

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = PublishTargetsRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { id } = await params;

  try {
    const asset = await prisma.contentAsset.findFirst({
      where: { id, organizationId },
      select: { id: true, businessBrainId: true },
    });
    if (!asset) {
      return NextResponse.json(
        { error: "CONTENT_NOT_FOUND", message: "Content asset not found for this organization" },
        { status: 404 },
      );
    }

    if (parsed.data.targets.length > 0) {
      const accountIds = parsed.data.targets.map((t) => t.accountId);
      // Only genuinely connected accounts (ACTIVE + OAuth token) can be
      // attached. DISCONNECTED rows used to attach and then silently stall.
      const gate = await requirePublishableAccountIds(organizationId, accountIds);
      if (gate) return gate;
    }

    const current = await prisma.publishTarget.findMany({
      where: { contentAssetId: id },
      select: { socialAccountId: true },
    });
    const kept = new Set(parsed.data.targets.map((t) => t.accountId));
    const toRemove = current.filter((row) => !kept.has(row.socialAccountId));

    await prisma.publishTarget.deleteMany({
      where: { contentAssetId: id, socialAccountId: { in: toRemove.map((row) => row.socialAccountId) } },
    });

    for (const target of parsed.data.targets) {
      await prisma.publishTarget.upsert({
        where: {
          contentAssetId_socialAccountId: {
            contentAssetId: id,
            socialAccountId: target.accountId,
          },
        },
        create: {
          organizationId,
          businessBrainId: asset.businessBrainId,
          contentAssetId: id,
          socialAccountId: target.accountId,
          status: target.scheduledFor ? "SCHEDULED" : "QUEUED",
          scheduledFor: target.scheduledFor ? new Date(target.scheduledFor) : null,
        },
        update: {
          status: target.scheduledFor ? "SCHEDULED" : "QUEUED",
          scheduledFor: target.scheduledFor ? new Date(target.scheduledFor) : null,
          error: null,
        },
      });
    }

    const targets = await prisma.publishTarget.findMany({
      where: { contentAssetId: id },
      include: {
        socialAccount: {
          select: { id: true, platform: true, username: true, displayName: true, status: true },
        },
      },
      orderBy: { createdAt: "asc" },
    });

    return NextResponse.json({ targets }, { status: 200 });
  } catch (error) {
    console.error(
      "[content/publish-targets] upsert failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      { error: "PUBLISH_TARGETS_FAILED", message: "Could not set publish targets" },
      { status: 500 },
    );
  }
}