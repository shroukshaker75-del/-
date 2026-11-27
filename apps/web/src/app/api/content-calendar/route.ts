import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import {
  ChannelRecommendationSchema,
  ContentCalendarError,
  ContentCalendarRequestSchema,
  ContentPillarSchema,
  currentMonth,
  parseShareToNumber,
  runContentCalendar,
  sanitizePromptArray,
  type ContentCalendarEvidence,
  type ContentCalendarPromptLayers,
  type ContentCalendarSchemaContext,
} from "@ai-marketing-os/domain";
import { z } from "zod";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { getMeteredGateway, toProviderErrorResponse } from "@/server/ai/ai-gateway";

// POST /api/content-calendar — generate the monthly content calendar
// Body: { month?: "YYYY-MM", organizationId? }
//
// Maps the latest APPROVED marketing strategy onto an executable month: one
// entry per day, each on a strategy pillar (exact name + format) and an
// allowed platform (strategy channels ∪ persona platforms). HARD GATE: no
// APPROVED strategy → 409 — the calendar must not be built on invented
// pillars. Warn-but-proceed for softer gaps (no brand book, no personas).
//
// GET /api/content-calendar — the org's calendars (newest first).

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = ContentCalendarRequestSchema.safeParse(rawBody);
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

  const month = parsed.data.month ?? currentMonth();

  // ─── HARD GATE: the calendar maps onto an approved strategy's pillars ──────
  const strategy = await prisma.marketingStrategy.findFirst({
    where: { organizationId, status: "APPROVED" },
    orderBy: { approvedAt: "desc" },
    select: {
      id: true,
      objective: true,
      channels: true,
      contentPillars: true,
      campaigns: true,
    },
  });

  if (!strategy) {
    return NextResponse.json(
      {
        error: "STRATEGY_REQUIRED",
        message:
          "Generate and approve a marketing strategy first — the calendar maps onto its content pillars.",
      },
      { status: 409 },
    );
  }

  // Strategy pillars/channels were validated on strategy generation; parse
  // defensively so a corrupt row fails loudly instead of inventing pillars.
  const pillarsParsed = z.array(ContentPillarSchema).min(2).max(5).safeParse(strategy.contentPillars);
  const channelsParsed = z.array(ChannelRecommendationSchema).min(1).safeParse(strategy.channels);
  if (!pillarsParsed.success || !channelsParsed.success) {
    return NextResponse.json(
      {
        error: "CALENDAR_FAILED",
        message: "Approved strategy has unreadable content pillars — regenerate the strategy.",
      },
      { status: 502 },
    );
  }
  const pillars = pillarsParsed.data;

  // Share-sum guard: the calendar's pillar allocation is derived from these
  // shares — a strategy whose shares don't sum to ~100% can't map onto a
  // full month. Regenerate the strategy instead of planning on broken math.
  const shareSum = pillars.reduce((sum, p) => sum + parseShareToNumber(p.share), 0);
  if (shareSum < 90 || shareSum > 110) {
    return NextResponse.json(
      {
        error: "CALENDAR_FAILED",
        message: "Approved strategy pillar shares do not sum to ~100% — regenerate the strategy.",
      },
      { status: 502 },
    );
  }

  // ─── Gather the remaining evidence layers (tenant-scoped) ──────────────────
  const [personas, brandBook, history] = await Promise.all([
    prisma.customerPersona.findMany({
      where: { organizationId, status: "COMPLETED" },
      orderBy: { createdAt: "desc" },
      take: 6,
      select: { id: true, name: true, ageRange: true, pains: true, goals: true, objections: true, platforms: true, buyingBehavior: true },
    }),
    prisma.brandBook.findFirst({
      where: { organizationId, status: "APPROVED" },
      orderBy: { approvedAt: "desc" },
      select: { id: true, voice: true, tone: true, dos: true, donts: true },
    }),
    prisma.marketingHistory.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: 6,
      select: { id: true, type: true, title: true, metrics: true },
    }),
  ]);

  // ─── Warn-but-proceed prerequisites (softer gaps than the strategy gate) ──
  const warnings: string[] = [];
  if (!brandBook) {
    warnings.push("No approved brand book yet — entry voice/tone defaults to the strategy's positioning language. Approve a brand book for a consistent voice.");
  }
  if (personas.length === 0) {
    warnings.push("No personas generated yet — platform targeting is inferred from strategy channels only. Generate personas for sharper targeting.");
  }
  if (history.length === 0) {
    warnings.push("No marketing history recorded yet — hooks rely on strategy and persona evidence rather than your own past performance.");
  }

  // ─── Allowed platforms: strategy channels ∪ persona platforms ─────────────
  const platformByLower = new Map<string, string>();
  for (const platform of [
    ...channelsParsed.data.map((c) => c.channel),
    ...personas.flatMap((p) => sanitizePromptArray(p.platforms, 6)),
  ]) {
    const key = platform.toLowerCase();
    if (!platformByLower.has(key)) {
      platformByLower.set(key, platform);
    }
    if (platformByLower.size >= 12) break;
  }
  const allowedPlatforms = [...platformByLower.values()];

  const evidence: ContentCalendarEvidence = {
    strategyId: strategy.id,
    personaIds: personas.map((p) => p.id),
    brandBookId: brandBook?.id,
    month,
  };

  const layers: ContentCalendarPromptLayers = {
    brain,
    strategy,
    personas,
    brandBook: brandBook ?? undefined,
    history,
    warnings,
    month,
    allowedPlatforms,
  };

  const schemaContext: ContentCalendarSchemaContext = {
    month,
    pillars: pillars.map((p) => ({ pillar: p.pillar, share: p.share, formats: p.formats })),
    allowedPlatforms,
  };

  // Full tier + metering: the calendar is a high-value synthesis — quality
  // over cost. Recorded in AiUsage like every other call.
  //
  // maxTokens: 30 entries of prose (hook + a 1-3 sentence `why`) is ~6k output
  // tokens, and the gateway's 8192 default is not enough headroom once the
  // model writes full sentences. Measured: calendar calls were returning with
  // ~2,800 truncated output tokens and a null finishReason, which surfaced as
  // a validation failure and a full-prompt repair retry. 16,384 fits the month
  // with room to spare; the repair pass is what bounds a runaway, not this.
  const gateway = getMeteredGateway({
    organizationId,
    feature: "content-calendar",
    step: "generate",
    maxTokens: 16384,
  });

  try {
    const result = await runContentCalendar({
      layers,
      schemaContext,
      // Full tier first. On a quota-blocked full tier the calendar degrades
      // to the lite model rather than failing entirely — a lite-tier month
      // beats no month, and the meter records which model actually ran.
      generateStructuredOutput: async (prompt, schema) => {
        try {
          return await gateway.generateStructuredOutput(prompt, schema);
        } catch (error) {
          if (error instanceof Error && /429|quota/i.test(error.message)) {
            console.warn(
              "[content-calendar] full tier quota exceeded — degrading to lite tier",
            );
            const liteGateway = getMeteredGateway({
              organizationId,
              feature: "content-calendar",
              step: "generate-lite-fallback",
              lite: true,
              maxTokens: 16384,
            });
            return liteGateway.generateStructuredOutput(prompt, schema);
          }
          throw error;
        }
      },
    });

    const row = await prisma.contentCalendar.create({
      data: {
        organizationId,
        businessBrainId: brain.id,
        strategyId: strategy.id,
        month,
        status: "DRAFT",
        entries: result.calendar.entries as unknown as Prisma.InputJsonValue,
        warnings: result.warnings as unknown as Prisma.InputJsonValue,
        evidence: evidence as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });

    return NextResponse.json(
      {
        calendarId: row.id,
        calendar: result.calendar,
        warnings: result.warnings,
        evidence,
      },
      { status: 200 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Calendar generation failed";
    if (!(error instanceof ContentCalendarError)) {
      console.error("[content-calendar] generation failed:", message);
    }
    return toProviderErrorResponse(error, {
      code: "CALENDAR_FAILED",
      fallbackMessage: "Calendar generation failed",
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

  try {
    const calendars = await prisma.contentCalendar.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: 10,
    });

    return NextResponse.json({ calendars }, { status: 200 });
  } catch (error) {
    console.error(
      "[content-calendar] list failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "CALENDAR_LIST_FAILED" }, { status: 500 });
  }
}
