import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { z } from "zod";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { AUTOMATION_ACTIONS, AUTOMATION_TRIGGERS } from "@/features/automations/server/automations";
import {
  extractPlatforms,
  hasStoredToken,
  requireActiveSocialAccounts,
} from "@/features/publishing/server/accounts";
import { checkRateLimit, rateLimitResponse } from "@/server/security/rate-limit";

// PATCH /api/automations/:id — rename / toggle / retarget a rule
// DELETE /api/automations/:id

const RulePatchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(300).nullable().optional(),
  trigger: z.enum(AUTOMATION_TRIGGERS).optional(),
  action: z.enum(AUTOMATION_ACTIONS).optional(),
  config: z.record(z.string(), z.unknown()).nullable().optional(),
  enabled: z.boolean().optional(),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const rl = await checkRateLimit("MUTATE", req);
  if (!rl.allowed) return rateLimitResponse(rl.resetMs);

  const { id } = await params;
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = RulePatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const existing = await prisma.automationRule.findFirst({
    where: { id, organizationId },
    select: { id: true, action: true, config: true },
  });
  if (!existing) {
    return NextResponse.json({ error: "Rule not found" }, { status: 404 });
  }
  const d = parsed.data;
  if (d.action === "RUN_AI_AGENT" || d.action === "GENERATE_CONTENT") {
    return NextResponse.json(
      { error: "This action is not implemented for rules — build it as a Workflow step instead." },
      { status: 400 },
    );
  }
  const nextAction = d.action ?? existing.action;
  // Re-arming or retargeting a publishing rule re-arms a worker: refuse when
  // the workspace has nothing genuinely connected. Renames and non-publishing
  // rules pass through.
  if (
    nextAction === "PUBLISH_CONTENT" &&
    (d.action !== undefined || d.config !== undefined || d.enabled === true)
  ) {
    const gate = await requireActiveSocialAccounts(
      organizationId,
      extractPlatforms((d.config ?? existing.config ?? {}) as unknown),
    );
    if (gate) return gate;

    const validation = await validatePublishConfig(
      organizationId,
      (d.config !== undefined ? d.config : existing.config) as unknown,
    );
    if (validation) return validation;
  }
  const rule = await prisma.automationRule.update({
    where: { id },
    data: {
      name: d.name ?? undefined,
      description: d.description === null ? null : d.description ?? undefined,
      trigger: d.trigger ?? undefined,
      action: d.action ?? undefined,
      config:
        d.config === undefined
          ? undefined
          : d.config === null
            ? Prisma.JsonNull
            : (d.config as unknown as Prisma.InputJsonValue),
      enabled: d.enabled ?? undefined,
    },
  });
  return NextResponse.json({ rule }, { status: 200 });
}

async function validatePublishConfig(
  organizationId: string,
  raw: unknown,
): Promise<NextResponse | null> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const config = raw as Record<string, unknown>;
  const assetId = typeof config.assetId === "string" ? config.assetId.trim() : "";
  const targetId = typeof config.targetId === "string" ? config.targetId.trim() : "";

  if (assetId) {
    const asset = await prisma.contentAsset.findFirst({
      where: { id: assetId, organizationId },
      select: { id: true },
    });
    if (!asset) {
      return NextResponse.json(
        {
          error: "PUBLISH_ASSET_INVALID",
          message: "That content asset doesn't belong to this workspace. Pick one from the list.",
        },
        { status: 400 },
      );
    }
  }

  if (targetId) {
    const target = await prisma.publishTarget.findFirst({
      where: { id: targetId, organizationId },
      select: {
        contentAssetId: true,
        socialAccount: { select: { status: true, token: true } },
      },
    });
    if (!target) {
      return NextResponse.json(
        {
          error: "PUBLISH_TARGET_INVALID",
          message: "That publish slot doesn't belong to this workspace. Pick one from the list.",
        },
        { status: 400 },
      );
    }
    if (target.socialAccount.status !== "ACTIVE" || !hasStoredToken(target.socialAccount.token)) {
      return NextResponse.json(
        {
          error: "ACCOUNT_NOT_CONNECTED",
          message:
            "The account on this publish slot isn't connected. Reconnect it with OAuth before running the rule.",
        },
        { status: 400 },
      );
    }
    if (assetId && target.contentAssetId !== assetId) {
      return NextResponse.json(
        {
          error: "PUBLISH_TARGET_MISMATCH",
          message: "The chosen publish slot belongs to a different post. Pick a matching asset and slot.",
        },
        { status: 400 },
      );
    }
  }

  return null;
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const rl = await checkRateLimit("MUTATE", req);
  if (!rl.allowed) return rateLimitResponse(rl.resetMs);

  const { id } = await params;
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const existing = await prisma.automationRule.findFirst({
    where: { id, organizationId },
    select: { id: true },
  });
  if (!existing) {
    return NextResponse.json({ error: "Rule not found" }, { status: 404 });
  }
  await prisma.automationRule.delete({ where: { id } });
  return NextResponse.json({ ok: true }, { status: 200 });
}
