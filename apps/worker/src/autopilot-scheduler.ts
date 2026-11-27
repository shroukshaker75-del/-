import { Queue, Worker } from "bullmq";
import type IORedis from "ioredis";
import { prisma } from "@ai-marketing-os/db";

// ─── Recurring video/post autopilot (server-side) ────────────────────────────
// Replaces the old browser-side AutopilotPanel loop (which died when the tab
// closed). Every minute the tick claims due AutomationSchedule rows.
// VIDEO_REEL: generates one reel per schedule via POST /api/media/video/ai-shorts,
//   then dispatches it via POST /api/media/video/ai-shorts/:id/dispatch.
// TEXT_POST: generates copy via POST /api/content (FACEBOOK_POST | X_POST |
//   LINKEDIN_POST), auto-approves it, then schedules PublishTargets for the slot.
//   The publishing worker picks SCHEDULED targets up within a minute, so text
//   posts reuse retries, heal, /published and calendar error explanations.
// Failures write a structured lastError {code, platform, retryable, fix,
// slotIso, at} + an Alert + a Recommendation + an ActivityLog so /automations,
// /agents/activity, /alerts, /intelligence/recommendations and /ask all see it.

export const AUTOPILOT_QUEUE_NAME = "autopilot";

const STYLE_ANGLES: Record<string, string[]> = {
  Natural: ["morning light hook", "real customer moment", "day-in-the-life", "close-up detail"],
  Funny: ["punchline hook", "fail-to-win", "duet bait", "meme sound angle"],
  Cinematic: ["slow push-in", "golden hour", "macro texture", "dramatic reveal"],
  Luxury: ["premium detail", "craft process", "quiet confidence", "unboxing"],
  Educational: ["myth bust", "3 tips", "before/after", "how it works"],
  "Behind-scenes": ["roastery floor", "packing order", "team intro", "machine sound"],
  Testimonial: ["customer quote", "star review", "transformation", "repeat buyer"],
  Trending: ["trending sound", "challenge format", "POV hook", "stitch bait"],
};

function webBase(): string {
  const raw = process.env.WEB_BASE_URL?.trim();
  if (raw) return raw.replace(/\/+$/, "");
  const port = process.env.PORT?.trim() || "3000";
  return `http://localhost:${port}`;
}

function nextAfter(recurrence: string, slot: Date, customDates: Date[]): Date | null {
  if (recurrence === "DAILY") return new Date(slot.getTime() + 86_400_000);
  if (recurrence === "CUSTOM") {
    const upcoming = customDates
      .map((d) => new Date(d).getTime())
      .filter((t) => !Number.isNaN(t) && t > slot.getTime())
      .sort((a, b) => a - b);
    return upcoming.length > 0 ? new Date(upcoming[0]) : null;
  }
  return new Date(slot.getTime() + 3600_000); // HOURLY default
}

export async function ensureAutopilotScheduler(connection: IORedis): Promise<void> {
  const queue = new Queue(AUTOPILOT_QUEUE_NAME, {
    connection,
    defaultJobOptions: { removeOnComplete: true, removeOnFail: 200 },
  });
  await queue
    .upsertJobScheduler("autopilot-tick", { every: 60_000 }, { name: "tick", data: {} })
    .catch(() => {});
  await queue.close().catch(() => {});
}

export function createAutopilotWorker(connection: IORedis): Worker {
  const worker = new Worker(
    AUTOPILOT_QUEUE_NAME,
    async (job) => {
      if (job.name === "tick") await processDueSchedules();
      else console.warn(`[autopilot] unknown job ${job.name}`);
    },
    { connection, lockDuration: 300_000, concurrency: 1 },
  );
  return worker;
}

async function processDueSchedules(): Promise<void> {
  const now = new Date();
  const due = await prisma.automationSchedule.findMany({
    where: { enabled: true, nextRunAt: { lte: now } },
    orderBy: { nextRunAt: "asc" },
    take: 10,
  });
  if (due.length === 0) return;
  for (const s of due) {
    const slot = new Date(s.nextRunAt);
    const slotIso = slot.toISOString();
    const following = nextAfter(s.recurrence, slot, (s.customDates as unknown as Date[]) ?? []);
    // Atomic claim: only one tick owns this slot. A loser skips (count 0).
    const claimed = await prisma.automationSchedule.updateMany({
      where: { id: s.id, nextRunAt: slot },
      data: following
        ? { nextRunAt: following }
        : { enabled: false, lastStatus: "Completed all custom slots", lastRunAt: now },
    });
    if (claimed.count === 0) continue;
    if (!following) continue;
    await runSlot(s.id, slotIso).catch((err) => {
      console.error(`[autopilot] schedule ${s.id} slot ${slotIso} failed:`, err instanceof Error ? err.message : String(err));
    });
  }
}

async function runSlot(scheduleId: string, slotIso: string): Promise<void> {
  const s = await prisma.automationSchedule.findUnique({ where: { id: scheduleId } });
  if (!s) return;
  const kind = (s as unknown as { kind?: string }).kind ?? "VIDEO_REEL";
  const fail = async (detail: string, structured?: { code: string; platform?: string; retryable: boolean; fix: string }) => {
    const at = new Date();
    await prisma.automationSchedule.update({
      where: { id: scheduleId },
      data: {
        lastRunAt: at,
        lastStatus: detail.slice(0, 200),
        lastError: {
          code: structured?.code ?? "AUTOPILOT_FAILED",
          platform: structured?.platform ?? null,
          retryable: structured?.retryable ?? false,
          fix: structured?.fix ?? "Open the schedule, check the error, then press Retry on the failed slot.",
          slotIso,
          at: at.toISOString(),
        } as never,
      },
    });
    // Surface everywhere the user looks: alerts feed, recommendations, activity.
    const platformSuffix = structured?.platform ? ` (${structured.platform})` : "";
    await prisma.alert.create({
      data: {
        organizationId: s.organizationId,
        businessBrainId: s.businessBrainId,
        title: `Autopilot slot failed${platformSuffix}: ${s.name}`,
        detail: `${detail.slice(0, 500)} Fix: ${structured?.fix ?? "check the schedule row, then retry."}`,
        severity: "high",
        href: "/automations",
      },
    }).catch(() => {});
    await prisma.recommendation.create({
      data: {
        organizationId: s.organizationId,
        businessBrainId: s.businessBrainId,
        priority: "HIGH",
        category: "CONTENT",
        title: `Fix autopilot "${s.name}"${platformSuffix}`,
        detail: `${detail.slice(0, 800)} Recommended fix: ${structured?.fix ?? "reconnect the account and retry the slot."}`,
        action: "FIX",
        actionLabel: structured?.platform ? `Fix ${structured.platform} slot` : "Fix schedule",
        href: structured?.platform ? "/social-accounts" : "/automations",
        source: "AUTOPILOT",
        status: "OPEN",
        tier: "draft",
        epistemic: "known",
        payload: { scheduleId, slotIso, code: structured?.code ?? "AUTOPILOT_FAILED" } as never,
        createdByAgent: "AutopilotScheduler",
      },
    }).catch(() => {});
    await prisma.activityLog.create({
      data: {
        organizationId: s.organizationId,
        businessBrainId: s.businessBrainId,
        entityType: "automation-schedule",
        entityId: scheduleId,
        action: "STATUS_CHANGED",
        detail: { slotIso, ok: false, error: detail.slice(0, 500), code: structured?.code ?? "AUTOPILOT_FAILED" } as never,
      },
    }).catch(() => {});
  };
  const succeed = async (detail: string, extra?: Record<string, unknown>) => {
    await prisma.automationSchedule.update({
      where: { id: scheduleId },
      data: {
        runCount: { increment: 1 },
        lastRunAt: new Date(),
        lastStatus: detail.slice(0, 200),
        lastError: null as never,
      },
    });
    await prisma.activityLog.create({
      data: {
        organizationId: s.organizationId,
        businessBrainId: s.businessBrainId,
        entityType: "automation-schedule",
        entityId: scheduleId,
        action: "SCHEDULED",
        detail: { slotIso, ok: true, detail: detail.slice(0, 500), ...(extra ?? {}) } as never,
      },
    }).catch(() => {});
    // A recovered slot must close its own failure backlog. Without this every
    // past FAILED slot keeps an OPEN "Fix autopilot" recommendation alive
    // forever, so Ask AI keeps proposing a fix for a schedule that is healthy
    // again — the pile only ever grows, because each hourly failure adds one
    // and no success ever removes one. Scoped to this schedule's own items.
    await prisma.recommendation
      .updateMany({
        where: {
          organizationId: s.organizationId,
          status: "OPEN",
          source: "AUTOPILOT",
          payload: { path: ["scheduleId"], equals: scheduleId },
        },
        data: { status: "DONE" },
      })
      .catch(() => {});
  };
  try {
    if (kind === "TEXT_POST") {
      await runTextPostSlot(s, slotIso, fail, succeed);
      return;
    }
    const subjectCtx = await resolveSubjectContext(s.organizationId, s.subjectKind, s.subjectId);
    const angles = STYLE_ANGLES[s.style] ?? STYLE_ANGLES.Natural;
    const angle = angles[s.runCount % angles.length];
    const varied = `${s.prompt}${subjectCtx} — Style: ${s.style}. Angle: ${angle} (#${s.runCount + 1}). Vertical 9:16, hook in first 2 seconds.`;
    const base = webBase();
    const headers = { "Content-Type": "application/json", "x-organization-id": s.organizationId };

    const g = await fetch(`${base}/api/media/video/ai-shorts`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        prompt: varied,
        durationSeconds: s.durationSeconds,
        aspectRatio: "9:16",
        voiceover: true,
        captions: true,
      }),
    });
    const gb = (await g.json().catch(() => ({}))) as { assetId?: string; message?: string; error?: string };
    if (!g.ok || !gb.assetId) {
      await fail(`FAILED: generate ${gb.message ?? gb.error ?? `HTTP ${g.status}`}`, {
        code: "GENERATE_FAILED",
        retryable: g.status >= 500,
        fix: g.status === 503
          ? "AI provider is not configured or quota-blocked — set the API key in Settings, then retry the slot."
          : "Generation failed — open the schedule prompt, shorten it, then retry the slot from /automations.",
      });
      return;
    }

    const hashtags = (s.hashtags as unknown as string[]) ?? [];
    const d = await fetch(`${base}/api/media/video/ai-shorts/${gb.assetId}/dispatch`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        platforms: (s.platforms as unknown as string[]).length > 0 ? s.platforms : ["TikTok"],
        ...((s.accountIds as unknown as string[]).length > 0 ? { accountIds: s.accountIds } : {}),
        ...(s.caption ? { caption: s.caption } : {}),
        ...(hashtags.length > 0 ? { hashtags } : {}),
        scheduledFor: slotIso,
        idempotencyKey: `autopilot-${scheduleId}-${slotIso}`.slice(0, 128),
      }),
    });
    const db = (await d.json().catch(() => ({}))) as { message?: string; error?: string };
    if (!d.ok) {
      await fail(`FAILED: dispatch ${db.message ?? db.error ?? `HTTP ${d.status}`}`, {
        code: "DISPATCH_FAILED",
        retryable: d.status >= 500,
        fix: "Dispatch failed — check /social-accounts for a DISCONNECTED token, reconnect, then retry the slot.",
      });
      return;
    }
    await succeed(`OK: reel ${gb.assetId} → ${(s.platforms as unknown as string[]).join("+")} @ ${slotIso}`, { assetId: gb.assetId });
  } catch (error) {
    await fail(`FAILED: ${error instanceof Error ? error.message : String(error)}`, {
      code: "AUTOPILOT_FAILED",
      retryable: false,
      fix: "Unexpected autopilot error — check worker logs, then retry the slot from /automations.",
    });
  }
}

/** Product/service context injected into reel + post prompts so the AI films
 *  the right thing (e.g. your wallet) instead of inventing one. Returns "" for
 *  CUSTOM/empty subjects. Never throws — a lookup failure must not kill a slot. */
async function resolveSubjectContext(
  organizationId: string,
  subjectKind: string | null | undefined,
  subjectId: string | null | undefined,
): Promise<string> {
  if (!subjectKind || subjectKind === "CUSTOM") return "";
  try {
    if (subjectKind === "PRODUCT") {
      if (!subjectId) return " Focus: a product from the Business Brain (any of them).";
      const p = await prisma.product.findFirst({
        where: { id: subjectId, organizationId },
        select: { name: true, description: true, benefits: true, targetCustomer: true },
      });
      if (!p) return "";
      const benefits = Array.isArray(p.benefits) ? (p.benefits as unknown[]).map(String).slice(0, 3).join("; ") : "";
      return ` About this exact product: "${p.name}"${p.description ? ` — ${p.description.slice(0, 300)}` : ""}${benefits ? ` Key benefits: ${benefits}.` : ""}${p.targetCustomer ? ` For: ${p.targetCustomer}.` : ""} Stay truthful to these facts.`;
    }
    if (subjectKind === "SERVICE") {
      if (!subjectId) return " Focus: a service from the Business Brain (any of them).";
      const sv = await prisma.service.findFirst({
        where: { id: subjectId, organizationId },
        select: { name: true, description: true, benefits: true, targetCustomer: true },
      });
      if (!sv) return "";
      const benefits = Array.isArray(sv.benefits) ? (sv.benefits as unknown[]).map(String).slice(0, 3).join("; ") : "";
      return ` About this exact service: "${sv.name}"${sv.description ? ` — ${sv.description.slice(0, 300)}` : ""}${benefits ? ` Key benefits: ${benefits}.` : ""}${sv.targetCustomer ? ` For: ${sv.targetCustomer}.` : ""} Stay truthful to these facts.`;
    }
  } catch {
    // Lookup is best-effort.
  }
  return "";
}

const TEXT_TONE_BY_STYLE: Record<string, string> = {  Natural: "FRIENDLY",
  Funny: "FUNNY",
  Cinematic: "PROFESSIONAL",
  Luxury: "LUXURY",
  Educational: "EDUCATIONAL",
  "Behind-scenes": "FRIENDLY",
  Testimonial: "PROFESSIONAL",
  Trending: "GEN_Z",
};

const TEXT_ANGLES = ["fresh hook", "customer pain angle", "benefit proof", "social proof", "offer close"];

function platformToAssetType(platform: string): string | null {
  const p = platform.trim().toUpperCase();
  if (p === "FACEBOOK") return "FACEBOOK_POST";
  if (p === "X") return "X_POST";
  if (p === "LINKEDIN") return "LINKEDIN_POST";
  return null;
}

async function runTextPostSlot(
  s: { id: string; organizationId: string; businessBrainId: string; name: string; prompt: string; style: string; platforms: unknown; accountIds: unknown; caption: string | null; hashtags: unknown; runCount: number; subjectKind?: string | null; subjectId?: string | null; assetType?: string | null },
  slotIso: string,
  fail: (detail: string, structured?: { code: string; platform?: string; retryable: boolean; fix: string }) => Promise<void>,
  succeed: (detail: string, extra?: Record<string, unknown>) => Promise<void>,
): Promise<void> {
  const base = webBase();
  const headers = { "Content-Type": "application/json", "x-organization-id": s.organizationId };
  const platforms = ((s.platforms as unknown as string[]) ?? []).filter(Boolean);
  const hashtags = ((s.hashtags as unknown as string[]) ?? []).filter(Boolean);
  const angle = TEXT_ANGLES[s.runCount % TEXT_ANGLES.length];
  const subjectCtx = await resolveSubjectContext(s.organizationId, s.subjectKind, s.subjectId);
  const subjectLine = subjectCtx || (s.subjectKind && s.subjectKind !== "CUSTOM" ? ` Focus: ${s.subjectKind.toLowerCase()} from the Business Brain.` : "");
  const brief = `${s.prompt}.${subjectLine} Angle for this hourly slot: ${angle} (#${s.runCount + 1}).${s.caption ? ` Required CTA/caption direction: ${s.caption}.` : ""}${hashtags.length > 0 ? ` Hashtags to weave in: ${hashtags.join(", ")}.` : ""}`;
  const tone = TEXT_TONE_BY_STYLE[s.style] ?? "FRIENDLY";

  // Resolve destination accounts: explicit accountIds win, else all ACTIVE on the platforms.
  let accountIds = ((s.accountIds as unknown as string[]) ?? []).filter(Boolean);
  if (accountIds.length === 0) {
    const accounts = await prisma.socialAccount.findMany({
      where: { organizationId: s.organizationId, status: "ACTIVE", platform: { in: platforms as never[] } },
      select: { id: true, platform: true },
    });
    if (accounts.length === 0) {
      await fail(`FAILED: no ACTIVE ${platforms.join("/")} account connected`, {
        code: "CREDENTIALS_MISSING",
        platform: platforms[0] ?? "social",
        retryable: false,
        fix: "Connect the account in /social-accounts, make sure its token is stored, then retry the slot.",
      });
      return;
    }
    accountIds = accounts.map((a) => a.id);
  } else {
    const matched = await prisma.socialAccount.findMany({
      where: { organizationId: s.organizationId, status: "ACTIVE", id: { in: accountIds } },
      select: { id: true, platform: true },
    });
    if (matched.length !== accountIds.length) {
      await fail("FAILED: one or more selected accounts are not connected", {
        code: "CREDENTIALS_MISSING",
        retryable: false,
        fix: "Open /social-accounts — reconnect the DISCONNECTED account, then retry the slot.",
      });
      return;
    }
  }

  // Group accounts by platform so each network gets its own copy type.
  const accountsByPlatform = new Map<string, string[]>();
  const resolved = await prisma.socialAccount.findMany({
    where: { organizationId: s.organizationId, id: { in: accountIds } },
    select: { id: true, platform: true },
  });
  for (const a of resolved) {
    const list = accountsByPlatform.get(a.platform) ?? [];
    list.push(a.id);
    accountsByPlatform.set(a.platform, list);
  }

  const madeAssets: string[] = [];
  for (const [platform, ids] of accountsByPlatform) {
    const assetType = (s.assetType as string | null) ?? platformToAssetType(platform);
    if (!assetType) {
      await fail(`FAILED: unsupported TEXT_POST platform ${platform}`, {
        code: "UNSUPPORTED",
        platform,
        retryable: false,
        fix: "TEXT_POST supports only Facebook, X and LinkedIn — edit the schedule destination.",
      });
      return;
    }
    const g = await fetch(`${base}/api/content`, {
      method: "POST",
      headers,
      body: JSON.stringify({ type: assetType, tone, brief }),
    });
    const gb = (await g.json().catch(() => ({}))) as { assetId?: string; message?: string; error?: string };
    if (!g.ok || !gb.assetId) {
      await fail(`FAILED: generate ${platform} copy ${gb.message ?? gb.error ?? `HTTP ${g.status}`}`, {
        code: "GENERATE_FAILED",
        platform,
        retryable: g.status >= 500,
        fix: g.status === 503
          ? "AI is not configured — set the provider key in Settings, then retry the slot."
          : g.status === 409
            ? "No APPROVED strategy yet — approve one in /strategy, then retry the slot."
            : "Copy generation failed — shorten the prompt, then retry the slot.",
      });
      return;
    }
    const a = await fetch(`${base}/api/content/${gb.assetId}/approve`, { method: "POST", headers });
    const ab = (await a.json().catch(() => ({}))) as { message?: string; error?: string };
    if (!a.ok) {
      await fail(`FAILED: approve ${platform} copy ${ab.message ?? ab.error ?? `HTTP ${a.status}`}`, {
        code: "APPROVE_FAILED",
        platform,
        retryable: false,
        fix: "Approval blocked it (often brand-integrity discount rule) — edit the asset in /content, then retry the slot.",
      });
      return;
    }
    const sc = await fetch(`${base}/api/content/${gb.assetId}/schedule`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        targets: ids.map((accountId) => ({
          accountId,
          scheduledFor: slotIso,
          ...(s.caption ? { caption: s.caption } : {}),
          ...(hashtags.length > 0 ? { hashtags } : {}),
        })),
      }),
    });
    const scb = (await sc.json().catch(() => ({}))) as { message?: string; error?: string };
    if (!sc.ok) {
      await fail(`FAILED: schedule ${platform} post ${scb.message ?? scb.error ?? `HTTP ${sc.status}`}`, {
        code: "SCHEDULE_FAILED",
        platform,
        retryable: sc.status >= 500,
        fix: sc.status === 409
          ? "Warm-up cap or approval gate blocked it — see the message, lift the cap or wait for the next slot."
          : "Scheduling failed — check the account status in /social-accounts, then retry the slot.",
      });
      return;
    }
    madeAssets.push(gb.assetId);
  }
  await succeed(`OK: post ${madeAssets.join(",")} → ${platforms.join("+")} @ ${slotIso}`, { assetIds: madeAssets });
}
