import { Prisma, prisma } from "@ai-marketing-os/db";

// ─── Automation engine (trigger → action) ────────────────────────────────────
// Users automate their work with rules like "when a HOT lead arrives → create
// an alert" or "when inbox spam arrives → archive it". Rules are evaluated
// from API routes after the triggering event is persisted.
//
// Triggers:
// - Event-driven: fired from API routes (LEAD_CREATED, INBOX_LEAD, INBOX_SPAM, EXPERIMENT_COMPLETED)
// - Scheduled: fired by worker cron (DAILY_SCHEDULED, HOURLY_SCHEDULED, WEEKLY_SCHEDULED, MONTHLY_SCHEDULED)
// - Worker events: fired from background jobs (VIDEO_COMPLETED, PUBLISH_COMPLETED, RESEARCH_COMPLETED, etc.)
// - Manual: triggered via API (MANUAL_RUN)

export const AUTOMATION_TRIGGERS = [
  // Event-driven (from web API)
  "LEAD_CREATED",
  "INBOX_LEAD",
  "INBOX_SPAM",
  "EXPERIMENT_COMPLETED",
  // Scheduled (from worker cron)
  "DAILY_SCHEDULED",
  "HOURLY_SCHEDULED",
  "WEEKLY_SCHEDULED",
  "MONTHLY_SCHEDULED",
  // Worker events (from background jobs)
  "VIDEO_COMPLETED",
  "VIDEO_FAILED",
  "PUBLISH_COMPLETED",
  "PUBLISH_FAILED",
  "RESEARCH_COMPLETED",
  "SCAN_COMPLETED",
  "REPURPOSE_COMPLETED",
  "SOURCE_VIDEO_COMPLETED",
  "TRENDS_SCAN_COMPLETED",
  "COMPETITOR_INTEL_COMPLETED",
  "ADS_RECOMMENDATION_READY",
  "ANALYST_REPORT_READY",
  // Manual
  "MANUAL_RUN",
] as const;

export type AutomationTrigger = (typeof AUTOMATION_TRIGGERS)[number];

export const AUTOMATION_ACTIONS = [
  // Core (existing)
  "CREATE_ALERT",
  "SET_LEAD_STATUS",
  "ARCHIVE_INBOX",
  "MARK_INBOX_READ",
  // Extended (worker-side)
  "CREATE_TASK",
  "SEND_NOTIFICATION",
  "CALL_WEBHOOK",
  "RUN_AI_AGENT",
  "GENERATE_CONTENT",
  "PUBLISH_CONTENT",
  "UPDATE_CRM",
  "LOG_METRIC",
] as const;

export type AutomationAction = (typeof AUTOMATION_ACTIONS)[number];

/** Lead statuses accepted by SET_LEAD_STATUS (mirrors the Prisma enum). */
export const LEAD_STATUS_OPTIONS = ["NEW", "ENGAGING", "QUALIFIED", "LOST"] as const;

/**
 * Actions that can only run inside the background worker. The web process
 * reports them as SKIPPED (with a reason) instead of pretending they ran.
 */
export const WORKER_ONLY_ACTIONS: readonly AutomationAction[] = [
  "CALL_WEBHOOK",
  "RUN_AI_AGENT",
  "GENERATE_CONTENT",
  "PUBLISH_CONTENT",
  "UPDATE_CRM",
  "LOG_METRIC",
];


export interface AutomationContext {
  organizationId: string;
  businessBrainId: string;
  // Event-driven
  leadId?: string;
  leadScore?: string | null;
  inboxId?: string;
  inboxCategory?: string;
  experimentId?: string;
  experimentWinner?: string | null;
  // Worker events
  videoProjectId?: string;
  videoVariantId?: string;
  publishTargetId?: string;
  researchId?: string;
  scanId?: string;
  repurposeId?: string;
  sourceVideoId?: string;
  trendsScanId?: string;
  competitorIntelId?: string;
  adsRecommendationId?: string;
  analystReportId?: string;
  // Scheduled
  scheduledAt?: string;
  // Manual
  userId?: string;
  // Generic
  [key: string]: unknown;
}

interface RuleRow {
  id: string;
  name: string;
  action: string;
  config: unknown;
}

export type AutomationRunStatus = "OK" | "SKIPPED" | "FAILED";

export interface AutomationRunOutcome {
  ruleId: string;
  ruleName: string;
  action: string;
  status: AutomationRunStatus;
  detail: string;
}

export interface EvaluateAutomationOptions {
  /** Only evaluate this rule (used by the per-rule test endpoint). */
  ruleId?: string;
  /** Preview the action without writing anything or logging a run. */
  dryRun?: boolean;
}

/**
 * Evaluate every enabled rule for a trigger and apply matching actions.
 * Never throws into the request path — failures are recorded as runs.
 *
 * Returns one outcome per evaluated rule so callers (the Test button) can
 * show exactly what happened instead of guessing from a fire-and-forget.
 */
export async function evaluateAutomations(
  trigger: AutomationTrigger,
  ctx: AutomationContext,
  options: EvaluateAutomationOptions = {},
): Promise<AutomationRunOutcome[]> {
  const where: Prisma.AutomationRuleWhereInput = {
    organizationId: ctx.organizationId,
    trigger,
    // Fan-out only fires enabled rules; a scoped Test must work on paused rules
    // too, otherwise "Test" would silently do nothing after a Pause.
    enabled: options.ruleId ? undefined : true,
  };
  if (options.ruleId) where.id = options.ruleId;

  let rules: RuleRow[];
  try {
    rules = await prisma.automationRule.findMany({
      where,
      select: { id: true, name: true, action: true, config: true },
    });
  } catch {
    return [];
  }

  const outcomes: AutomationRunOutcome[] = [];

  for (const rule of rules) {
    let outcome: AutomationRunOutcome;
    try {
      const result = await applyAction(rule, ctx, { dryRun: options.dryRun });
      outcome = {
        ruleId: rule.id,
        ruleName: rule.name,
        action: rule.action,
        status: result.status,
        detail: result.detail,
      };
    } catch (error) {
      outcome = {
        ruleId: rule.id,
        ruleName: rule.name,
        action: rule.action,
        status: "FAILED",
        detail: error instanceof Error ? error.message.slice(0, 200) : "Action failed",
      };
    }

    outcomes.push(outcome);

    // A dry run must be side-effect free: no run rows, counters or timestamps.
    if (options.dryRun) continue;

    try {
      await prisma.automationRun.create({
        data: {
          ruleId: rule.id,
          organizationId: ctx.organizationId,
          trigger,
          status: outcome.status,
          detail: outcome.detail,
        },
      });
      // Count real executions, not attempts that were skipped. Skipped runs
      // are still logged above so the UI can explain why nothing happened.
      if (outcome.status === "OK") {
        await prisma.automationRule.update({
          where: { id: rule.id },
          data: { runCount: { increment: 1 }, lastRunAt: new Date() },
        });
      }
    } catch {
      // Run logging must never break the request.
    }
  }

  // Unified workflows share the same event bus: ACTIVE workflows whose trigger
  // matches this event get a QUEUED run (best-effort, never throws). Never do
  // this for a scoped/manual test of a single rule.
  if (!options.ruleId) {
    await fanOutWorkflowEvent(trigger, ctx).catch(() => {});
  }

  return outcomes;
}

/**
 * Create one QUEUED WorkflowRun per ACTIVE event-triggered workflow.
 * Idempotency key binds workflow + event + entity so a retried webhook
 * converges instead of double-running.
 */
async function fanOutWorkflowEvent(trigger: AutomationTrigger, ctx: AutomationContext): Promise<void> {
  const workflows = await prisma.workflow.findMany({
    where: { organizationId: ctx.organizationId, status: "ACTIVE" },
    select: { id: true, version: true, businessBrainId: true, trigger: true },
  });
  const { enqueueWorkflowRun } = await import("@/server/queues/workflow-queue");
  for (const wf of workflows) {
    const t = wf.trigger as { kind?: string; event?: string };
    if (t?.kind !== "event" || t?.event !== trigger) continue;
    const entity = [ctx.leadId, ctx.inboxId, ctx.experimentId, ctx.videoProjectId, ctx.publishTargetId, ctx.researchId]
      .filter(Boolean)
      .join("-");
    const key = `wf-ev-${wf.id}-${trigger}-${entity || "noentity"}`.slice(0, 128);
    const existing = await prisma.workflowRun.findUnique({ where: { idempotencyKey: key } });
    if (existing) continue;
    const run = await prisma.workflowRun.create({
      data: {
        workflowId: wf.id,
        organizationId: ctx.organizationId,
        businessBrainId: wf.businessBrainId,
        status: "QUEUED",
        workflowVersion: wf.version,
        trigger: { kind: "event", event: trigger, context: ctx } as never,
        idempotencyKey: key,
      },
    });
    await enqueueWorkflowRun(run.id, ctx.organizationId).catch(() => {
      // Queue down: the workflow tick reclaims QUEUED runs.
    });
  }
}

function configOf(rule: RuleRow): Record<string, unknown> {
  return (rule.config ?? {}) as Record<string, unknown>;
}

interface ActionOutcome {
  status: "OK" | "SKIPPED";
  detail: string;
}

interface ApplyActionOptions {
  dryRun?: boolean;
}

async function applyAction(
  rule: RuleRow,
  ctx: AutomationContext,
  options: ApplyActionOptions = {},
): Promise<ActionOutcome> {
  const cfg = configOf(rule);
  const dryRun = options.dryRun === true;
  switch (rule.action as AutomationAction) {
    case "CREATE_ALERT": {
      const title =
        typeof cfg.title === "string" && cfg.title.trim()
          ? cfg.title.trim()
          : `Automation: ${rule.name}`;
      const detail =
        typeof cfg.detail === "string" && cfg.detail.trim()
          ? cfg.detail.trim()
          : describeContext(ctx);
      const severity = typeof cfg.severity === "string" ? cfg.severity : "info";
      const href = typeof cfg.href === "string" ? cfg.href : null;
      if (dryRun) {
        return { status: "OK", detail: `Would create alert "${title}" (${severity})` };
      }
      await prisma.alert.create({
        data: {
          organizationId: ctx.organizationId,
          businessBrainId: ctx.businessBrainId,
          title,
          detail,
          severity,
          href,
        },
      });
      return { status: "OK", detail: `Alert created: ${title}` };
    }
    case "SET_LEAD_STATUS": {
      if (!ctx.leadId) {
        return {
          status: "SKIPPED",
          detail:
            "Skipped: this trigger carries no lead record — use a LEAD_CREATED trigger (new lead or landing-page capture).",
        };
      }
      const status =
        typeof cfg.status === "string" ? cfg.status : "ENGAGING";
      if (!LEAD_STATUS_OPTIONS.includes(status as (typeof LEAD_STATUS_OPTIONS)[number])) {
        return {
          status: "SKIPPED",
          detail: `Skipped: unknown lead status "${status}". Choose ${LEAD_STATUS_OPTIONS.join(", ")}.`,
        };
      }
      if (dryRun) {
        return { status: "OK", detail: `Would move lead ${ctx.leadId} to ${status}` };
      }
      const updated = await prisma.lead.updateMany({
        where: { id: ctx.leadId, organizationId: ctx.organizationId },
        data: { status: status as Prisma.LeadUpdateInput["status"] },
      });
      if (updated.count === 0) {
        return { status: "SKIPPED", detail: "Skipped: lead not found in this workspace." };
      }
      return { status: "OK", detail: `Lead moved to ${status}` };
    }
    case "ARCHIVE_INBOX": {
      if (!ctx.inboxId) {
        return { status: "SKIPPED", detail: "Skipped: this trigger carries no inbox message." };
      }
      if (dryRun) {
        return { status: "OK", detail: `Would archive inbox message ${ctx.inboxId}` };
      }
      const updated = await prisma.inboxMessage.updateMany({
        where: { id: ctx.inboxId, organizationId: ctx.organizationId },
        data: { status: "ARCHIVED" },
      });
      if (updated.count === 0) {
        return { status: "SKIPPED", detail: "Skipped: inbox message not found in this workspace." };
      }
      return { status: "OK", detail: "Inbox message archived" };
    }
    case "MARK_INBOX_READ": {
      if (!ctx.inboxId) {
        return { status: "SKIPPED", detail: "Skipped: this trigger carries no inbox message." };
      }
      if (dryRun) {
        return { status: "OK", detail: `Would mark inbox message ${ctx.inboxId} read` };
      }
      const updated = await prisma.inboxMessage.updateMany({
        where: { id: ctx.inboxId, organizationId: ctx.organizationId },
        data: { status: "READ" },
      });
      if (updated.count === 0) {
        return { status: "SKIPPED", detail: "Skipped: inbox message not found in this workspace." };
      }
      return { status: "OK", detail: "Inbox message marked read" };
    }
    case "CREATE_TASK": {
      const { title, description, assigneeId, dueDate, priority } = cfg as {
        title?: string;
        description?: string;
        assigneeId?: string;
        dueDate?: string;
        priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
      };
      if (!title?.trim()) {
        return {
          status: "SKIPPED",
          detail: "Skipped: task title is required — edit the rule and add one.",
        };
      }
      if (dryRun) {
        return { status: "OK", detail: `Would create task "${title.trim()}"` };
      }
      // Find a valid user in the organization to use as creator
      const member = await prisma.userOrganization.findFirst({
        where: { organizationId: ctx.organizationId },
        select: { userId: true },
      });
      const createdById = member?.userId ?? (ctx.userId as string) ?? "system";
      await prisma.collaborationTask.create({
        data: {
          organizationId: ctx.organizationId,
          businessBrainId: ctx.businessBrainId,
          title: title.trim(),
          description: description?.trim() ?? "",
          assigneeId: assigneeId ?? null,
          dueAt: dueDate ? new Date(dueDate) : null,
          priority: (priority ?? "MEDIUM") as "LOW" | "MEDIUM" | "HIGH" | "URGENT",
          createdById,
        },
      });
      return { status: "OK", detail: `Task created: ${title.trim()}` };
    }
    case "SEND_NOTIFICATION": {
      const { message, severity } = cfg as { message?: string; severity?: string };
      const detail = message?.trim() || describeContext(ctx);
      if (dryRun) {
        return { status: "OK", detail: `Would send notification "${detail}"` };
      }
      await prisma.alert.create({
        data: {
          organizationId: ctx.organizationId,
          businessBrainId: ctx.businessBrainId,
          title: `Notification: ${rule.name}`,
          detail,
          severity: severity ?? "info",
        },
      });
      return { status: "OK", detail: "Notification sent" };
    }
    // Worker-only actions. The web process cannot run these; say so instead of
    // logging a misleading OK.
    case "CALL_WEBHOOK":
    case "RUN_AI_AGENT":
    case "GENERATE_CONTENT":
    case "PUBLISH_CONTENT":
    case "UPDATE_CRM":
    case "LOG_METRIC":
      return {
        status: "SKIPPED",
        detail: `Skipped: ${rule.action} runs only in the background worker — start the worker or build this step as a workflow.`,
      };
    default:
      return { status: "SKIPPED", detail: `Skipped: unknown action ${rule.action}` };
  }
}

function describeContext(ctx: AutomationContext): string {
  const parts: string[] = [];
  if (ctx.leadScore) parts.push(`lead score ${ctx.leadScore}`);
  if (ctx.inboxCategory) parts.push(`inbox ${ctx.inboxCategory.toLowerCase()}`);
  if (ctx.experimentWinner) parts.push(`experiment winner ${ctx.experimentWinner}`);
  return parts.length ? `Triggered with ${parts.join(", ")}.` : "Triggered by automation rule.";
}
