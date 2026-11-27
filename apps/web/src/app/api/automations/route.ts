import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { Queue } from "bullmq";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { z } from "zod";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { AUTOMATION_ACTIONS, AUTOMATION_TRIGGERS } from "@/features/automations/server/automations";
import { extractPlatforms, requireActiveSocialAccounts } from "@/features/publishing/server/accounts";
import { redisConfigured, redisConnectionOptions } from "@/server/queues/redis-queue";
import { checkRateLimit, rateLimitResponse } from "@/server/security/rate-limit";

// GET /api/automations — list rules with recent runs
// POST /api/automations — create a rule:
// { name, description?, trigger, action, config?, enabled? }

const RuleCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(300).optional().or(z.literal("")),
  trigger: z.enum(AUTOMATION_TRIGGERS),
  action: z.enum(AUTOMATION_ACTIONS),
  config: z.record(z.string(), z.unknown()).optional(),
  enabled: z.boolean().optional(),
});

// Bounds and memory for the worker-status probe. A single slow round-trip used
// to report a false "worker offline", so we bound each read, retry once, and
// fall back to the most recent good reading while it is still fresh.
const WORKER_STATUS_TIMEOUT_MS = 2_500;
const LAST_KNOWN_TTL_MS = 60_000;
let lastKnownWorker: { online: boolean; at: number } | null = null;

/** One `getWorkersCount()` read, bounded so a hung Redis cannot stall the request. */
async function readWorkerCount(queue: Queue): Promise<number> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      queue.getWorkersCount(),
      new Promise<number>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), WORKER_STATUS_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Report whether a worker is actually consuming the automation queue. Redis
 * being up is not enough: a rule on a scheduled/worker trigger sits in the
 * queue forever when no worker is running, and used to look "enabled" in the
 * UI. `getWorkersCount()` asks Redis which workers registered for this queue.
 */
async function automationWorkerStatus(): Promise<{
  workerOnline: boolean;
  redisConfigured: boolean;
}> {
  if (!redisConfigured()) return { workerOnline: false, redisConfigured: false };

  const queue = new Queue("automation", { connection: redisConnectionOptions() });
  // BullMQ re-emits connection errors on the queue. Without a listener an
  // unreachable Redis would crash the request process instead of showing the
  // "worker offline" state we want here.
  queue.on("error", () => {});
  try {
    let count: number | null = null;
    try {
      count = await readWorkerCount(queue);
    } catch {
      // One immediate retry: a single slow round-trip should not read as offline.
      try {
        count = await readWorkerCount(queue);
      } catch {
        count = null;
      }
    }

    if (count !== null) {
      const online = count > 0;
      lastKnownWorker = { online, at: Date.now() };
      return { workerOnline: online, redisConfigured: true };
    }
    // Both attempts failed. Trust the most recent good reading while it is
    // fresh so the badge stays steady; with none, fall back to offline (fail
    // closed — a queued rule would genuinely not fire with no worker).
    if (lastKnownWorker && Date.now() - lastKnownWorker.at < LAST_KNOWN_TTL_MS) {
      return { workerOnline: lastKnownWorker.online, redisConfigured: true };
    }
    return { workerOnline: false, redisConfigured: true };
  } finally {
    await queue.close().catch(() => {});
  }
}

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const rules = await prisma.automationRule.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
    include: {
      runs: { orderBy: { createdAt: "desc" }, take: 5 },
      _count: { select: { runs: true } },
    },
  });
  // Readiness prereqs so /agents can warn before a rule silently never fires.
  // Best-effort: a count failure must never break the rule list.
  let readiness: {
    activeSocialAccounts: number;
    publishTargets: number;
    leads: number;
    inboxMessages: number;
  } = { activeSocialAccounts: 0, publishTargets: 0, leads: 0, inboxMessages: 0 };
  try {
    const [activeSocialAccounts, publishTargets, leads, inboxMessages] = await Promise.all([
      prisma.socialAccount.count({
        where: {
          organizationId,
          status: "ACTIVE",
          AND: [{ token: { not: null } }, { token: { not: "" } }],
        },
      }),
      prisma.publishTarget.count({ where: { organizationId } }),
      prisma.lead.count({ where: { organizationId } }),
      prisma.inboxMessage.count({ where: { organizationId } }),
    ]);
    readiness = { activeSocialAccounts, publishTargets, leads, inboxMessages };
  } catch {
    // Keep zeroed readiness — UI treats it as "unknown", not "blocked".
  }
  const status = await automationWorkerStatus();
  return NextResponse.json(
    {
      rules,
      triggers: AUTOMATION_TRIGGERS,
      actions: AUTOMATION_ACTIONS,
      readiness,
      ...status,
    },
    { status: 200 },
  );
}

export async function POST(req: NextRequest) {
  const rl = await checkRateLimit("MUTATE", req);
  if (!rl.allowed) return rateLimitResponse(rl.resetMs);

  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  // Validate after auth so an unauthenticated caller cannot probe the rule
  // schema (same ordering as the other mutation routes).
  const parsed = RuleCreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }
  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();
  const d = parsed.data;
  // Catalog actions that have no rule executor. They would always fail/skip;
  // the same capability is available as a Workflow step.
  if (d.action === "RUN_AI_AGENT" || d.action === "GENERATE_CONTENT") {
    return NextResponse.json(
      { error: "This action is not implemented for rules — build it as a Workflow step instead." },
      { status: 400 },
    );
  }
  // A publishing rule that can never fire is worse than no rule: refuse it
  // when nothing is connected. Non-publishing rules (alerts, tasks, inbox)
  // stay available without an account.
  if (d.action === "PUBLISH_CONTENT") {
    const gate = await requireActiveSocialAccounts(organizationId, extractPlatforms(d.config ?? {}));
    if (gate) return gate;
  }
  const rule = await prisma.automationRule.create({
    data: {
      organizationId,
      businessBrainId: brain.id,
      name: d.name,
      description: d.description || null,
      trigger: d.trigger,
      action: d.action,
      config: d.config as unknown as Prisma.InputJsonValue | undefined,
      enabled: d.enabled ?? true,
    },
  });
  return NextResponse.json({ rule }, { status: 201 });
}
