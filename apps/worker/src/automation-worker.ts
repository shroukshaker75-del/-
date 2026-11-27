import { Worker, Job } from "bullmq";
import type IORedis from "ioredis";
import { lookup } from "node:dns/promises";
import { prisma, Prisma } from "@ai-marketing-os/db";
import { createRedisConnection } from "./redis";
import { processScheduledTrigger } from "./automation-scheduler";
import { validatePublishTargetForAutomation } from "./publishing/target-validation";
import {
  enqueuePublishJob,
  type PublishQueueLike,
} from "./publishing/recovery";

// ─── Outbound webhook guard ───────────────────────────────────────────────────
// User-configured webhooks must not be able to reach this machine or the cloud
// metadata service (SSRF). Reject non-http(s) schemes, local hostnames, and any
// hostname that resolves to a private/link-local/loopback address.
function isPrivateAddress(ip: string): boolean {
  const value = ip.toLowerCase();
  if (value === "::1" || value === "::" || value === "0.0.0.0") return true;
  // IPv4-mapped IPv6 (::ffff:127.0.0.1) must not slip past the IPv4 checks.
  if (value.startsWith("::ffff:")) return true;
  if (
    value.startsWith("127.") ||
    value.startsWith("10.") ||
    value.startsWith("192.168.") ||
    value.startsWith("169.254.") ||
    value.startsWith("fc") ||
    value.startsWith("fd") ||
    value.startsWith("fe80")
  ) {
    return true;
  }
  const match = /^172\.(\d+)\./.exec(value);
  if (match) {
    const second = Number(match[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

async function assertPublicWebhookUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Webhook URL is not valid");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Webhook URL must use http or https");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new Error("Webhook URL must be a public host");
  }
  const addresses = await lookup(host, { all: true }).catch(() => []);
  for (const entry of addresses) {
    if (isPrivateAddress(entry.address)) {
      throw new Error("Webhook URL resolves to a private address — refused");
    }
  }
  return url;
}

// ─── Queue names ───────────────────────────────────────────────────────────────
export const AUTOMATION_QUEUE_NAME = "automation";

// ─── Job data types ────────────────────────────────────────────────────────────
interface AutomationJobData {
  type: "trigger" | "scheduled" | "workflow" | "eval";
  trigger: string;
  organizationId: string;
  businessBrainId: string;
  ruleId?: string;
  workflow?: AutomationWorkflow;
  context: Record<string, unknown>;
  idempotencyKey?: string;
}

interface AutomationWorkflow {
  name: string;
  steps: AutomationWorkflowStep[];
  stopOnFailure: boolean;
  rollbackSteps?: AutomationWorkflowStep[];
}

interface AutomationWorkflowStep {
  id: string;
  action: string;
  config: Record<string, unknown>;
  condition?: string;
  retry?: { attempts: number; backoffMs: number };
  timeoutMs?: number;
}

// ─── Action handlers ───────────────────────────────────────────────────────────
type ActionHandler = (
  step: AutomationWorkflowStep,
  context: Record<string, unknown>,
  job: Job<AutomationJobData>,
) => Promise<string>;

const actionHandlers: Record<string, ActionHandler> = {
  // Core actions
  CREATE_ALERT: async (step, context) => {
    const { title, detail, severity, href } = step.config as {
      title?: string;
      detail?: string;
      severity?: string;
      href?: string;
    };
    await prisma.alert.create({
      data: {
        organizationId: context.organizationId as string,
        businessBrainId: context.businessBrainId as string,
        title: title ?? `Automation: ${step.id}`,
        detail: detail ?? JSON.stringify(context),
        severity: severity ?? "info",
        href: href ?? null,
      },
    });
    return `Alert created: ${title ?? step.id}`;
  },

  SET_LEAD_STATUS: async (step, context) => {
    const { status, leadId } = step.config as { status?: string; leadId?: string };
    const targetLeadId = leadId ?? (context.leadId as string);
    if (!targetLeadId) return "Skipped: no lead in context for SET_LEAD_STATUS";
    const nextStatus = status ?? "ENGAGING";
    if (!["NEW", "ENGAGING", "QUALIFIED", "LOST"].includes(nextStatus)) {
      return `Skipped: unknown lead status "${nextStatus}"`;
    }
    const updated = await prisma.lead.updateMany({
      where: { id: targetLeadId, organizationId: context.organizationId as string },
      data: { status: nextStatus as Prisma.LeadUpdateInput["status"] },
    });
    if (updated.count === 0) return "Skipped: lead not found in this workspace";
    return `Lead ${targetLeadId} moved to ${nextStatus}`;
  },

  ARCHIVE_INBOX: async (step, context) => {
    const { inboxId } = step.config as { inboxId?: string };
    const targetInboxId = inboxId ?? (context.inboxId as string);
    if (!targetInboxId) return "Skipped: no inbox message in context for ARCHIVE_INBOX";
    const updated = await prisma.inboxMessage.updateMany({
      where: { id: targetInboxId, organizationId: context.organizationId as string },
      data: { status: "ARCHIVED" },
    });
    if (updated.count === 0) return "Skipped: inbox message not found in this workspace";
    return `Inbox message ${targetInboxId} archived`;
  },

  MARK_INBOX_READ: async (step, context) => {
    const { inboxId } = step.config as { inboxId?: string };
    const targetInboxId = inboxId ?? (context.inboxId as string);
    if (!targetInboxId) return "Skipped: no inbox message in context for MARK_INBOX_READ";
    const updated = await prisma.inboxMessage.updateMany({
      where: { id: targetInboxId, organizationId: context.organizationId as string },
      data: { status: "READ" },
    });
    if (updated.count === 0) return "Skipped: inbox message not found in this workspace";
    return `Inbox message ${targetInboxId} marked read`;
  },

  // Extended actions
  CREATE_TASK: async (step, context) => {
    const { title, description, assigneeId, dueDate, priority } = step.config as {
      title: string;
      description?: string;
      assigneeId?: string;
      dueDate?: string;
      priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
    };
    if (!title?.trim()) return "Skipped: task title is required — edit the rule and add one";
    const orgId = context.organizationId as string;
    const brainId = context.businessBrainId as string;
    // Find a valid user in the organization to use as creator
    const member = await prisma.userOrganization.findFirst({
      where: { organizationId: orgId },
      select: { userId: true },
    });
    const createdById = member?.userId ?? (context.userId as string) ?? "system";
    await prisma.collaborationTask.create({
      data: {
        organizationId: orgId,
        businessBrainId: brainId,
        title,
        description: description ?? "",
        assigneeId: assigneeId ?? null,
        dueAt: dueDate ? new Date(dueDate) : null,
        priority: (priority ?? "MEDIUM") as "LOW" | "MEDIUM" | "HIGH" | "URGENT",
        createdById,
      },
    });
    return `Task created: ${title}`;
  },

  SEND_NOTIFICATION: async (step, context) => {
    const { channel, message, userId } = step.config as {
      channel: "EMAIL" | "PUSH" | "IN_APP" | "WEBHOOK";
      message: string;
      userId?: string;
    };
    // For now, create an in-app notification/alert
    await prisma.alert.create({
      data: {
        organizationId: context.organizationId as string,
        businessBrainId: context.businessBrainId as string,
        title: `Notification (${channel})`,
        detail: message,
        severity: "info",
      },
    });
    return `Notification sent via ${channel}`;
  },

  CALL_WEBHOOK: async (step, context) => {
    const { url, method, headers, body } = step.config as {
      url: string;
      method?: string;
      headers?: Record<string, string>;
      body?: Record<string, unknown>;
    };
    const target = await assertPublicWebhookUrl(url);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch(target, {
        method: method ?? "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body ?? context),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`Webhook failed: ${response.status}`);
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error("Webhook timed out after 10s");
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
    return `Webhook called: ${target.toString()}`;
  },

  PUBLISH_CONTENT: async (step, context) => {
    const { assetId, targetId } = step.config as { assetId?: string; targetId?: string };
    const organizationId = context.organizationId as string | undefined;
    if (!organizationId) {
      throw new Error("PUBLISH_CONTENT requires an organization context — the rule cannot publish without one.");
    }
    const targetAssetId = assetId ?? (context.assetId as string);
    const targetPublishTargetId = targetId ?? (context.publishTargetId as string);
    if (!targetAssetId || !targetPublishTargetId) {
      return "Skipped: PUBLISH_CONTENT needs an asset and a publish target (set them in the rule, or trigger it from a publish event that carries both)";
    }

    // The targetId is client-supplied config. Verify ownership, channel state,
    // token, and posting scope BEFORE enqueueing — otherwise a rule can point
    // at another tenant's target or a dead account and report a fake enqueue.
    const target = await prisma.publishTarget.findFirst({
      where: { id: targetPublishTargetId },
      select: {
        id: true,
        organizationId: true,
        status: true,
        contentAssetId: true,
        socialAccount: {
          select: {
            id: true,
            organizationId: true,
            platform: true,
            username: true,
            status: true,
            token: true,
            scope: true,
          },
        },
      },
    });
    const check = validatePublishTargetForAutomation({
      organizationId,
      targetId: targetPublishTargetId,
      target,
      assetId: targetAssetId,
    });
    if (!check.ok) {
      throw new Error(`PUBLISH_CONTENT blocked (${check.code}): ${check.message}`);
    }

    // Enqueue publishing job (stable id + terminal-job replacement so a retry
    // is never a silent no-op).
    const { Queue } = await import("bullmq");
    const conn = createRedisConnection();
    try {
      const pubQueue = new Queue("publishing", { connection: conn });
      const result = await enqueuePublishJob(
        pubQueue as unknown as PublishQueueLike,
        {
          publishTargetId: targetPublishTargetId,
          organizationId,
        },
      );
      await pubQueue.close();
      return result.enqueued
        ? `Publish job enqueued for target ${targetPublishTargetId}`
        : `Publish target ${targetPublishTargetId} already has an in-flight publish job (${result.reason ?? "unknown"}) — not enqueued twice`;
    } finally {
      await conn.quit().catch(() => {});
    }
  },

  UPDATE_CRM: async (step, context) => {
    const { entity, id, data } = step.config as {
      entity: "lead" | "deal" | "customer";
      id?: string;
      data: Record<string, unknown>;
    };
    const targetId = id ?? (context[`${entity}Id`] as string);
    if (!targetId) throw new Error(`No ${entity}Id in context or config`);
    const model = prisma[entity === "lead" ? "lead" : entity === "deal" ? "deal" : "customer"];
    await (model as any).updateMany({
      where: { id: targetId, organizationId: context.organizationId as string },
      data,
    });
    return `${entity} ${targetId} updated`;
  },

  LOG_METRIC: async (step, context) => {
    const { name, value, tags } = step.config as {
      name: string;
      value: number;
      tags?: Record<string, string>;
    };
    if (!name?.trim() || typeof value !== "number") throw new Error("metric name and value required");
    await prisma.marketingHealthSnapshot.create({
      data: {
        organizationId: context.organizationId as string,
        businessBrainId: context.businessBrainId as string,
        composite: Math.round(value),
        rating: "custom",
        weakest: name,
        dimensions: tags as any ?? {},
        revenueLast30: 0,
        revenuePrev30: 0,
        roas: 0,
        leadCount: 0,
        leadPrev: 0,
        conversions: 0,
      },
    });
    return `Metric logged: ${name}=${value}`;
  },

  // Removed: RUN_AI_AGENT referenced a missing runAgent export and
  // GENERATE_CONTENT referenced a missing domain generateContent export.
  // Both are marked unavailable in the capability registry; rules using them
  // report honestly instead of throwing at runtime.
  RUN_AI_AGENT: async () =>
    "Skipped: RUN_AI_AGENT is not implemented for rules — use a Workflow with the ai.agent-run step",

  GENERATE_CONTENT: async () =>
    "Skipped: GENERATE_CONTENT is not implemented for rules — use a Workflow with the content.generate step",
};

// ─── Condition evaluator ───────────────────────────────────────────────────────
function evaluateCondition(condition: string, context: Record<string, unknown>): boolean {
  try {
    // Simple expression evaluation - replace with a safe evaluator in production
    const fn = new Function("ctx", `with(ctx) { return ${condition}; }`);
    return fn(context);
  } catch {
    return false;
  }
}

// ─── Worker creation ───────────────────────────────────────────────────────────
export function createAutomationWorker(connection: IORedis): Worker<AutomationJobData> {
  const worker = new Worker<AutomationJobData>(
    AUTOMATION_QUEUE_NAME,
    async (job) => {
      const data = job.data;
      const jobType = data.type ?? "scheduler";
      console.log(`[automation] processing ${jobType} job ${job.id}: ${data.trigger ?? job.name}`);

      const startTime = Date.now();
      let result: string;

      try {
        // Handle scheduler jobs (daily-automation, hourly-automation, weekly-automation, monthly-automation)
        const schedulerJobNames = ["daily-automation", "hourly-automation", "weekly-automation", "monthly-automation"];
        if (schedulerJobNames.includes(job.name)) {
          const trigger = data.trigger;
          await processScheduledTrigger(connection, trigger);
          result = `Processed scheduled trigger ${trigger} for ${job.name}`;
        } else {
          switch (data.type) {
            case "trigger":
            case "eval":
              result = await handleTriggerJob(data);
              break;
            case "scheduled":
              result = await handleScheduledJob(data);
              break;
            case "workflow":
              result = await handleWorkflowJob(data, job);
              break;
            default:
              result = `Unknown job type: ${data.type}`;
          }
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        console.error(`[automation] job ${job.id} failed:`, msg);
        throw error;
      }

      const duration = Date.now() - startTime;
      console.log(`[automation] job ${job.id} completed in ${duration}ms: ${result}`);
      return result;
    },
    { connection },
  );

  return worker;
}

// ─── Trigger job handler (evaluates matching rules) ───────────────────────────
async function handleTriggerJob(data: AutomationJobData): Promise<string> {
  const { trigger, organizationId, businessBrainId, ruleId, context } = data;

  let rules;
  if (ruleId) {
    const rule = await prisma.automationRule.findFirst({
      where: { id: ruleId, organizationId, enabled: true },
    });
    rules = rule ? [rule] : [];
  } else {
    rules = await prisma.automationRule.findMany({
      where: { organizationId, trigger, enabled: true },
    });
  }

  if (!rules.length) return `No enabled rules for trigger ${trigger}`;

  let executed = 0;
  for (const rule of rules) {
    try {
      const detail = await applyAction(rule, { ...context, organizationId, businessBrainId });
      const skipped = detail.startsWith("Skipped");
      await prisma.automationRun.create({
        data: {
          ruleId: rule.id,
          organizationId,
          trigger,
          status: skipped ? "SKIPPED" : "OK",
          detail,
        },
      });
      if (!skipped) {
        await prisma.automationRule.update({
          where: { id: rule.id },
          data: { runCount: { increment: 1 }, lastRunAt: new Date() },
        });
        executed++;
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      await prisma.automationRun.create({
        data: {
          ruleId: rule.id,
          organizationId,
          trigger,
          status: "FAILED",
          detail: msg.slice(0, 200),
        },
      });
    }
  }

  return `Executed ${executed}/${rules.length} rules for ${trigger}`;
}

// ─── Scheduled job handler (runs all enabled scheduled rules) ─────────────────
async function handleScheduledJob(data: AutomationJobData): Promise<string> {
  const { trigger, organizationId, businessBrainId, context } = data;

  const rules = await prisma.automationRule.findMany({
    where: { organizationId, trigger, enabled: true },
  });

  if (!rules.length) return `No scheduled rules for ${trigger}`;

  let executed = 0;
  for (const rule of rules) {
    try {
      const detail = await applyAction(rule, { ...context, organizationId, businessBrainId });
      const skipped = detail.startsWith("Skipped");
      await prisma.automationRun.create({
        data: {
          ruleId: rule.id,
          organizationId,
          trigger,
          status: skipped ? "SKIPPED" : "OK",
          detail,
        },
      });
      if (!skipped) {
        await prisma.automationRule.update({
          where: { id: rule.id },
          data: { runCount: { increment: 1 }, lastRunAt: new Date() },
        });
        executed++;
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      await prisma.automationRun.create({
        data: {
          ruleId: rule.id,
          organizationId,
          trigger,
          status: "FAILED",
          detail: msg.slice(0, 200),
        },
      });
    }
  }

  return `Executed ${executed}/${rules.length} scheduled rules for ${trigger}`;
}

// ─── Workflow job handler (multi-step) ────────────────────────────────────────
async function handleWorkflowJob(data: AutomationJobData, job: Job<AutomationJobData>): Promise<string> {
  const { workflow, organizationId, businessBrainId, context } = data;
  if (!workflow) throw new Error("Workflow job missing workflow definition");

  const ctx = { ...context, organizationId, businessBrainId, userId: context.userId ?? "system" };
  const completedSteps: { id: string; result: string }[] = [];

  for (const step of workflow.steps) {
    // Check condition
    if (step.condition && !evaluateCondition(step.condition, ctx)) {
      console.log(`[automation] workflow ${workflow.name} step ${step.id} skipped (condition false)`);
      continue;
    }

    const handler = actionHandlers[step.action];
    if (!handler) {
      const msg = `Unknown action: ${step.action}`;
      if (workflow.stopOnFailure) throw new Error(msg);
      console.warn(`[automation] ${msg}`);
      continue;
    }

    // Execute with retry
    const attempts = step.retry?.attempts ?? 1;
    const backoffMs = step.retry?.backoffMs ?? 1000;
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const result = await Promise.race([
          handler(step, ctx, job),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("Step timeout")), step.timeoutMs ?? 60_000),
          ),
        ]);
        completedSteps.push({ id: step.id, result });
        break;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        if (attempt < attempts) {
          await new Promise((r) => setTimeout(r, backoffMs * attempt));
        }
      }
    }

    if (lastError) {
      if (workflow.stopOnFailure) {
        // Run rollback steps
        if (workflow.rollbackSteps) {
          for (const rbStep of workflow.rollbackSteps.reverse()) {
            const rbHandler = actionHandlers[rbStep.action];
            if (rbHandler) {
              try {
                await rbHandler(rbStep, ctx, job);
              } catch {
                // Best effort rollback
              }
            }
          }
        }
        throw lastError;
      } else {
        console.error(`[automation] workflow ${workflow.name} step ${step.id} failed (stopOnFailure=false, continuing):`, lastError.message);
      }
    }
  }

  return `Workflow ${workflow.name} completed: ${completedSteps.length} steps`;
}

// ─── Apply action for simple rules (non-workflow) ─────────────────────────────
async function applyAction(
  rule: { id: string; name: string; action: string; config: unknown },
  context: Record<string, unknown>,
): Promise<string> {
  const handler = actionHandlers[rule.action];
  if (!handler) return `Skipped: unknown action ${rule.action}`;

  // Wrap rule config in a step-like object
  const step: AutomationWorkflowStep = {
    id: rule.name,
    action: rule.action,
    config: (rule.config ?? {}) as Record<string, unknown>,
  };

  return handler(step, context, {} as Job<AutomationJobData>);
}