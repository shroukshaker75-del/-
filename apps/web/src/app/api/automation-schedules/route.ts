import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { z } from "zod";
import { getBusinessBrain, brainMissingResponse } from "@/lib/business-brain";
import { resolveOrganizationId } from "@/lib/org";
import { requireActiveSocialAccounts } from "@/lib/social-gate";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

// GET /api/automation-schedules — list recurring video/post autopilots
// POST /api/automation-schedules — create one:
// { name?, prompt, style?, platforms?, accountIds?, caption?, hashtags?,
//   recurrence, customDates?, durationSeconds?, startAt?, enabled? }

const DISPLAY_PLATFORMS = ["TikTok", "Instagram", "YouTube", "Facebook", "X", "LinkedIn"] as const;
const VIDEO_PLATFORMS = ["TikTok", "Instagram", "YouTube"] as const;
const TEXT_PLATFORMS = ["Facebook", "X", "LinkedIn"] as const;
const TEXT_ASSET_TYPES = ["FACEBOOK_POST", "X_POST", "LINKEDIN_POST"] as const;

const ScheduleCreateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  prompt: z.string().trim().min(10).max(2000),
  style: z.string().trim().min(1).max(40).optional(),
  kind: z.enum(["VIDEO_REEL", "TEXT_POST"]).optional(),
  assetType: z.enum(TEXT_ASSET_TYPES).optional(),
  subjectKind: z.enum(["PRODUCT", "SERVICE", "CUSTOM"]).optional(),
  subjectId: z.string().trim().min(1).max(64).optional(),
  platforms: z.array(z.enum(DISPLAY_PLATFORMS)).min(1).max(3).optional(),
  accountIds: z.array(z.string().trim().min(1).max(64)).max(10).optional(),
  caption: z.string().trim().max(2200).optional().or(z.literal("")),
  hashtags: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  recurrence: z.enum(["HOURLY", "DAILY", "CUSTOM"]),
  customDates: z.array(z.string().min(1).max(64)).max(24).optional(),
  durationSeconds: z.number().int().min(5).max(300).optional(),
  startAt: z.string().min(1).max(64).optional(),
  enabled: z.boolean().optional(),
});

function parseWhen(raw: string | undefined, fallback: Date): Date {
  if (!raw) return fallback;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? fallback : d;
}

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const schedules = await prisma.automationSchedule.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json({ schedules }, { status: 200 });
}

export async function POST(req: NextRequest) {
  const rl = await checkRateLimit("MUTATE", req);
  if (!rl.allowed) return rateLimitResponse(rl.resetMs);

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = ScheduleCreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();
  const d = parsed.data;
  const kind = d.kind ?? "VIDEO_REEL";

  // TEXT_POST needs an explicit copy type; VIDEO_REEL keeps the old reel pipeline.
  if (kind === "TEXT_POST" && !d.assetType) {
    return NextResponse.json(
      { error: "TEXT_POST needs assetType: FACEBOOK_POST | X_POST | LINKEDIN_POST" },
      { status: 400 },
    );
  }
  if (kind === "VIDEO_REEL" && d.assetType) {
    return NextResponse.json(
      { error: "assetType only applies to TEXT_POST schedules" },
      { status: 400 },
    );
  }
  const wanted = d.platforms ?? [];
  if (kind === "VIDEO_REEL" && wanted.some((p) => !(VIDEO_PLATFORMS as readonly string[]).includes(p))) {
    return NextResponse.json(
      { error: "VIDEO_REEL supports only TikTok | Instagram | YouTube — use TEXT_POST for Facebook | X | LinkedIn" },
      { status: 400 },
    );
  }
  if (kind === "TEXT_POST" && wanted.some((p) => !(TEXT_PLATFORMS as readonly string[]).includes(p))) {
    return NextResponse.json(
      { error: "TEXT_POST supports only Facebook | X | LinkedIn" },
      { status: 400 },
    );
  }
  // Subject must exist when referenced so hourly posts never invent products.
  if (d.subjectKind === "PRODUCT" && d.subjectId) {
    const found = await prisma.product.count({ where: { id: d.subjectId, organizationId } });
    if (found === 0) {
      return NextResponse.json({ error: "Selected product was not found in this workspace." }, { status: 400 });
    }
  }
  if (d.subjectKind === "SERVICE" && d.subjectId) {
    const found = await prisma.service.count({ where: { id: d.subjectId, organizationId } });
    if (found === 0) {
      return NextResponse.json({ error: "Selected service was not found in this workspace." }, { status: 400 });
    }
  }

  if (d.recurrence === "CUSTOM") {
    const dates = (d.customDates ?? [])
      .map((s) => new Date(s))
      .filter((x) => !Number.isNaN(x.getTime()))
      .sort((a, b) => a.getTime() - b.getTime());
    if (dates.length === 0) {
      return NextResponse.json(
        { error: "CUSTOM needs at least one valid date in customDates" },
        { status: 400 },
      );
    }
  }
  if ((d.platforms ?? []).length === 0 && (d.accountIds ?? []).length === 0) {
    // Platforms default to TikTok below; explicit empty would schedule nowhere.
  }

  const now = new Date();
  const start = parseWhen(d.startAt, now);
  // A publishing schedule without a connected page can never dispatch.
  const gate = await requireActiveSocialAccounts(organizationId, d.platforms ?? []);
  if (gate) return gate;
  if ((d.accountIds ?? []).length > 0) {
    const matched = await prisma.socialAccount.count({
      where: {
        organizationId,
        status: "ACTIVE",
        id: { in: d.accountIds },
        AND: [{ token: { not: null } }, { token: { not: "" } }],
      },
    });
    if (matched !== d.accountIds!.length) {
      return NextResponse.json(
        { error: "One or more selected accounts are not connected." },
        { status: 400 },
      );
    }
  }
  const customDates =
    d.recurrence === "CUSTOM"
      ? (d.customDates ?? [])
          .map((s) => new Date(s))
          .filter((x) => !Number.isNaN(x.getTime()))
          .sort((a, b) => a.getTime() - b.getTime())
      : [];
  // First slot: CUSTOM → first future date (or first date); otherwise start.
  const nextRunAt =
    d.recurrence === "CUSTOM"
      ? (customDates.find((x) => x.getTime() >= now.getTime()) ?? customDates[0])
      : start;

  const schedule = await prisma.automationSchedule.create({
    data: {
      organizationId,
      businessBrainId: brain.id,
      name: d.name?.trim() || (kind === "TEXT_POST" ? "Post autopilot" : "Video autopilot"),
      prompt: d.prompt.trim(),
      style: d.style?.trim() || "Natural",
      platforms: d.platforms ?? (kind === "TEXT_POST" ? ["Facebook"] : ["TikTok"]),
      accountIds: (d.accountIds ?? []).map((s) => s.trim()).filter(Boolean),
      caption: d.caption?.trim() || null,
      hashtags: (d.hashtags ?? []).map((s) => s.trim().replace(/^#+/, "").toLowerCase()).filter(Boolean),
      kind,
      assetType: d.assetType ?? null,
      subjectKind: d.subjectKind ?? null,
      subjectId: d.subjectId?.trim() || null,
      recurrence: d.recurrence,
      customDates,
      durationSeconds: d.durationSeconds ?? 15,
      startAt: start,
      nextRunAt,
      enabled: d.enabled ?? true,
    },
  });
  return NextResponse.json({ schedule }, { status: 201 });
}
