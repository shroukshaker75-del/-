import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { z } from "zod";
import { resolveOrganizationId } from "@/server/tenancy/org";
import {
  requireActiveSocialAccounts,
  requirePublishableAccountIds,
} from "@/features/publishing/server/accounts";
import { checkRateLimit, rateLimitResponse } from "@/server/security/rate-limit";

// PATCH /api/automation-schedules/[id] — { enabled?, recurrence?, ... } (toggle mostly)
// DELETE /api/automation-schedules/[id] — remove the schedule

const PatchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  prompt: z.string().trim().min(10).max(2000).optional(),
  style: z.string().trim().min(1).max(40).optional(),
  kind: z.enum(["VIDEO_REEL", "TEXT_POST"]).optional(),
  assetType: z.enum(["FACEBOOK_POST", "LINKEDIN_POST"]).optional(),
  subjectKind: z.enum(["PRODUCT", "SERVICE", "CUSTOM"]).optional(),
  subjectId: z.string().trim().max(64).optional(),
  platforms: z.array(z.enum(["Facebook", "Instagram", "YouTube", "LinkedIn"])).min(1).max(4).optional(),
  accountIds: z.array(z.string().trim().min(1).max(64)).max(10).optional(),
  caption: z.string().trim().max(2200).optional().or(z.literal("")),
  hashtags: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  recurrence: z.enum(["HOURLY", "DAILY", "CUSTOM"]).optional(),
  customDates: z.array(z.string().min(1).max(64)).max(24).optional(),
  durationSeconds: z.number().int().min(5).max(300).optional(),
  startAt: z.string().min(1).max(64).optional(),
  enabled: z.boolean().optional(),
});

export async function PATCH(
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
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = PatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }
  const existing = await prisma.automationSchedule.findFirst({ where: { id, organizationId } });
  if (!existing) {
    return NextResponse.json({ error: "Schedule not found" }, { status: 404 });
  }
  const d = parsed.data;
  const nextSubjectKind = d.subjectKind ?? (existing as unknown as { subjectKind?: string | null }).subjectKind ?? "CUSTOM";
  const nextSubjectId = d.subjectId !== undefined ? (d.subjectId.trim() || null) : (existing as unknown as { subjectId?: string | null }).subjectId ?? null;
  if (nextSubjectKind === "PRODUCT" && nextSubjectId) {
    const found = await prisma.product.count({ where: { id: nextSubjectId, organizationId } });
    if (found === 0) {
      return NextResponse.json({ error: "Selected product was not found in this workspace." }, { status: 400 });
    }
  }
  if (nextSubjectKind === "SERVICE" && nextSubjectId) {
    const found = await prisma.service.count({ where: { id: nextSubjectId, organizationId } });
    if (found === 0) {
      return NextResponse.json({ error: "Selected service was not found in this workspace." }, { status: 400 });
    }
  }
  // Re-enabling re-arms worker generation, and changing the account list
  // re-points where posts go: both need genuinely connected accounts.
  if (d.enabled === true || d.accountIds !== undefined) {
    const gate = await requireActiveSocialAccounts(
      organizationId,
      (d.platforms as string[] | undefined) ?? (existing.platforms as unknown as string[]),
    );
    if (gate) return gate;

    const accountIds =
      d.accountIds ??
      ((existing.accountIds as unknown as string[] | null | undefined) ?? []);
    const accountGate = await requirePublishableAccountIds(organizationId, accountIds);
    if (accountGate) return accountGate;
  }
  const data: Record<string, unknown> = {};
  if (d.name !== undefined) data.name = d.name.trim();
  if (d.prompt !== undefined) data.prompt = d.prompt.trim();
  if (d.style !== undefined) data.style = d.style.trim() || "Natural";
  if (d.kind !== undefined) data.kind = d.kind;
  if (d.assetType !== undefined) data.assetType = d.assetType;
  if (d.subjectKind !== undefined) data.subjectKind = d.subjectKind;
  if (d.subjectId !== undefined) data.subjectId = d.subjectId.trim() || null;
  // CUSTOM subject drops any stale item link so slots stop referencing it.
  if (d.subjectKind === "CUSTOM") data.subjectId = null;
  if (d.platforms !== undefined) data.platforms = d.platforms;
  if (d.accountIds !== undefined) data.accountIds = d.accountIds.map((s) => s.trim()).filter(Boolean);
  if (d.caption !== undefined) data.caption = d.caption.trim() || null;
  if (d.hashtags !== undefined) {
    data.hashtags = d.hashtags.map((s) => s.trim().replace(/^#+/, "").toLowerCase()).filter(Boolean);
  }
  if (d.recurrence !== undefined) data.recurrence = d.recurrence;
  if (d.customDates !== undefined) {
    data.customDates = d.customDates
      .map((s) => new Date(s))
      .filter((x) => !Number.isNaN(x.getTime()))
      .sort((a, b) => a.getTime() - b.getTime());
  }
  if (d.durationSeconds !== undefined) data.durationSeconds = d.durationSeconds;
  if (d.startAt !== undefined) {
    const when = new Date(d.startAt);
    if (!Number.isNaN(when.getTime())) {
      data.startAt = when;
      // Re-arm: resuming/editing start re-points the next slot when still enabled.
      if (existing.enabled && (d.enabled ?? true)) data.nextRunAt = when;
    }
  }
  if (d.enabled !== undefined) {
    data.enabled = d.enabled;
    // Re-enabling re-arms from now so a stale nextRunAt fires immediately once, then paces.
    if (d.enabled && !existing.enabled) data.nextRunAt = new Date();
  }
  const schedule = await prisma.automationSchedule.update({ where: { id }, data: data as never });
  return NextResponse.json({ schedule }, { status: 200 });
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
  await prisma.automationSchedule.deleteMany({ where: { id, organizationId } });
  // A deleted schedule must not leave a dead "Fix autopilot …" recommendation
  // behind: those point at a row that no longer exists, so their action button
  // is a dead end and they resurface on Ask AI forever. Close any that named
  // this schedule (linked via payload.scheduleId). Alerts are a historical log
  // with no schedule link, so they are intentionally left in place.
  await prisma.recommendation
    .updateMany({
      where: {
        organizationId,
        status: "OPEN",
        source: "AUTOPILOT",
        payload: { path: ["scheduleId"], equals: id },
      },
      data: { status: "DISMISSED" },
    })
    .catch(() => {});
  return NextResponse.json({ ok: true }, { status: 200 });
}
