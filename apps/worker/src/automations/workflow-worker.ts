import { publicFetch, workerHeaders } from "@ai-marketing-os/domain/server";
import { Queue, Worker } from "bullmq";
import type IORedis from "ioredis";
import { prisma, Prisma } from "@ai-marketing-os/db";
import { getCapability } from "@ai-marketing-os/domain";
import "../bootstrap/redis";

// ─── Unified workflow worker ─────────────────────────────────────────────────
// Executes persisted Workflow definitions step-by-step. One queue, two jobs:
//   tick — every minute: create runs for due ACTIVE scheduled workflows,
//          resume WAITING_APPROVAL runs, re-enqueue stranded QUEUED runs.
//   run  — execute one WorkflowRun to completion (or pause/fail).
//
// Handlers reuse existing systems: http steps call the same web routes the UI
// uses; db steps write the same tables. Nothing here simulates success: every
// step records input/output/duration/attempts, failures stop downstream steps,
// and retries are bounded. Tab-close safe (unlike the old browser loop).

export const WORKFLOW_QUEUE_NAME = "workflow";

interface WorkflowJobData {
  kind: "run" | "tick";
  runId?: string;
  organizationId?: string;
}

interface StepDef {
  id: string;
  capabilityId: string;
  config?: Record<string, unknown>;
  condition?: string;
  approvalRequired?: boolean;
  retry?: { attempts?: number; backoffMs?: number };
}

const TERMINAL_RUN = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

function webBase(): string {
  const raw = process.env.WEB_BASE_URL?.trim();
  if (raw) return raw.replace(/\/+$/, "");
  return "http://localhost:3000";
}

/** Twin of web lib/workflows.ts nextRunAfter (worker cannot import apps/web). */
function nextRunAfter(kind: string, dates: string[], from: Date): Date | null {
  const t = from.getTime();
  if (kind === "hourly") return new Date(t + 3600_000);
  if (kind === "daily") return new Date(t + 86_400_000);
  if (kind === "weekly") return new Date(t + 7 * 86_400_000);
  if (kind === "monthly") {
    const d = new Date(from);
    d.setMonth(d.getMonth() + 1);
    return d;
  }
  if (kind === "custom-dates") {
    const upcoming = dates
      .map((d) => new Date(d).getTime())
      .filter((x) => !Number.isNaN(x) && x > t)
      .sort((a, b) => a - b);
    return upcoming.length > 0 ? new Date(upcoming[0]) : null;
  }
  return null;
}

function evaluateCondition(condition: string, ctx: Record<string, unknown>): boolean {
  try {
    const fn = new Function("steps", `with(steps) { return ${condition}; }`);
    return Boolean(fn(ctx));
  } catch {
    return false;
  }
}

export async function ensureWorkflowScheduler(connection: IORedis): Promise<void> {
  const queue = new Queue(WORKFLOW_QUEUE_NAME, {
    connection,
    defaultJobOptions: { removeOnComplete: true, removeOnFail: 200 },
  });
  await queue
    .upsertJobScheduler("workflow-tick", { every: 60_000 }, { name: "tick", data: { kind: "tick" } })
    .catch(() => {});
  await queue.close().catch(() => {});
}

export function createWorkflowWorker(connection: IORedis): Worker {
  const worker = new Worker<WorkflowJobData>(
    WORKFLOW_QUEUE_NAME,
    async (job) => {
      if (job.name === "tick" || job.data.kind === "tick") {
        await processTick(connection);
        return "tick done";
      }
      if (job.data.kind === "run" && job.data.runId) {
        await executeRun(job.data.runId, connection);
        return "run done";
      }
      return `unknown job ${job.name}`;
    },
    { connection, lockDuration: 300_000, concurrency: 2 },
  );
  return worker;
}

async function enqueueRunJob(connection: IORedis, runId: string, organizationId: string, delayMs?: number): Promise<void> {
  const queue = new Queue(WORKFLOW_QUEUE_NAME, { connection });
  try {
    await queue.add(
      "run",
      { kind: "run", runId, organizationId },
      {
        jobId: `wfrun-${runId}${delayMs ? `-d${Date.now()}` : ""}`,
        attempts: 2,
        backoff: { type: "exponential", delay: 10_000 },
        ...(delayMs ? { delay: delayMs } : {}),
        removeOnComplete: 100,
        removeOnFail: 500,
      },
    );
  } finally {
    await queue.close().catch(() => {});
  }
}

// ─── Tick ────────────────────────────────────────────────────────────────────

async function processTick(connection: IORedis): Promise<void> {
  const now = new Date();
  // 1. Due scheduled workflows → atomic claim → create run → enqueue.
  // Kind filter happens in JS (Prisma JSON path filters can't express `in`).
  const candidates = await prisma.workflow.findMany({
    where: { status: "ACTIVE", nextRunAt: { lte: now } },
    take: 20,
    orderBy: { nextRunAt: "asc" },
  });
  const due = candidates.filter((wf) =>
    ["once", "hourly", "daily", "weekly", "monthly", "custom-dates"].includes(
      ((wf.trigger ?? {}) as { kind?: string }).kind ?? "",
    ),
  ).slice(0, 10);
  for (const wf of due) {
    const trigger = wf.trigger as { kind: string; dates?: string[] };
    const slot = new Date(wf.nextRunAt as unknown as string);
    const following = nextRunAfter(trigger.kind, trigger.dates ?? [], slot);
    const claimed = await prisma.workflow.updateMany({
      where: { id: wf.id, nextRunAt: slot },
      data: following
        ? { nextRunAt: following }
        : { status: "PAUSED", nextRunAt: null },
    });
    if (claimed.count === 0) continue; // another tick owns this slot
    const slotIso = slot.toISOString();
    const key = `wf-${wf.id}-${slotIso}`.slice(0, 128);
    const existing = await prisma.workflowRun.findUnique({ where: { idempotencyKey: key } });
    if (existing) continue;
    const run = await prisma.workflowRun.create({
      data: {
        workflowId: wf.id,
        organizationId: wf.organizationId,
        businessBrainId: wf.businessBrainId,
        status: "QUEUED",
        workflowVersion: wf.version,
        trigger: { kind: trigger.kind, slotIso } as never,
        slotIso,
        idempotencyKey: key,
      },
    });
    await prisma.workflow.update({
      where: { id: wf.id },
      data: { runCount: { increment: 1 }, lastRunAt: now },
    }).catch(() => {});
    await enqueueRunJob(connection, run.id, wf.organizationId).catch(() => {
      // Queue down: run stays QUEUED, reclaimed by step 3 below.
    });
  }

  // 2. WAITING_APPROVAL runs → check the linked approval, resume or fail.
  const waiting = await prisma.workflowRun.findMany({
    where: { status: "WAITING_APPROVAL" },
    take: 20,
  });
  for (const run of waiting) {
    const approval = await prisma.approvalRequest.findFirst({
      where: { organizationId: run.organizationId, entityType: "workflow-run", entityId: run.id },
      orderBy: { createdAt: "desc" },
    });
    if (!approval) continue;
    if (approval.stage === "APPROVED") {
      await prisma.workflowRun.update({ where: { id: run.id }, data: { status: "QUEUED" } });
      await enqueueRunJob(connection, run.id, run.organizationId).catch(() => {});
    } else if (approval.stage === "REJECTED") {
      await prisma.workflowRun.update({
        where: { id: run.id },
        data: { status: "FAILED", finishedAt: new Date(), error: "Approval rejected by reviewer." },
      });
      await logActivity(run, "STATUS_CHANGED", { to: "FAILED", reason: "approval-rejected" }).catch(() => {});
    }
  }

  // 3. Stranded QUEUED runs (queue was down) → re-enqueue.
  const stranded = await prisma.workflowRun.findMany({
    where: { status: "QUEUED", createdAt: { lte: new Date(now.getTime() - 120_000) } },
    take: 20,
  });
  for (const run of stranded) {
    await enqueueRunJob(connection, run.id, run.organizationId).catch(() => {});
  }
}

// ─── Run execution ───────────────────────────────────────────────────────────

async function logActivity(
  run: { organizationId: string; businessBrainId: string | null; id: string },
  action: "CREATED" | "STATUS_CHANGED",
  detail: Record<string, unknown>,
): Promise<void> {
  if (!run.businessBrainId) return;
  await prisma.activityLog.create({
    data: {
      organizationId: run.organizationId,
      businessBrainId: run.businessBrainId,
      entityType: "workflow-run",
      entityId: run.id,
      action: action as never,
      detail: detail as never,
    },
  });
}

async function executeRun(runId: string, connection: IORedis): Promise<void> {
  const run = await prisma.workflowRun.findUnique({ where: { id: runId } });
  if (!run || TERMINAL_RUN.has(run.status) || run.status === "PAUSED") return;

  const workflow = await prisma.workflow.findUnique({ where: { id: run.workflowId } });
  if (!workflow || workflow.status !== "ACTIVE") {
    await prisma.workflowRun.update({
      where: { id: runId },
      data: { status: "CANCELLED", finishedAt: new Date(), error: "Workflow is no longer ACTIVE." },
    });
    return;
  }

  // Launch-approval gate: no APPROVED approval for this version → request once, wait.
  if (workflow.launchApprovalRequired) {
    const ok = await prisma.approvalRequest.findFirst({
      where: {
        organizationId: run.organizationId,
        entityType: "workflow",
        entityId: `${workflow.id}:v${run.workflowVersion}`,
        stage: "APPROVED",
      },
    });
    if (!ok) {
      const pending = await prisma.approvalRequest.findFirst({
        where: {
          organizationId: run.organizationId,
          entityType: "workflow",
          entityId: `${workflow.id}:v${run.workflowVersion}`,
          stage: { notIn: ["APPROVED", "REJECTED"] as never },
        },
      });
      if (!pending) {
        await prisma.approvalRequest.create({
          data: {
            organizationId: run.organizationId,
            businessBrainId: workflow.businessBrainId,
            entityType: "workflow",
            entityId: `${workflow.id}:v${run.workflowVersion}`,
            title: `Launch workflow "${workflow.name}" v${run.workflowVersion}`,
            stage: "MANAGER_REVIEW" as never,
            snapshot: { workflowId: workflow.id, runId } as never,
          },
        });
      }
      await prisma.workflowRun.update({ where: { id: runId }, data: { status: "WAITING_APPROVAL" } });
      return;
    }
  }

  // Pinned definition: the version this run started on, not later edits.
  const versionRow = await prisma.workflowVersion.findUnique({
    where: { workflowId_version: { workflowId: workflow.id, version: run.workflowVersion } },
  });
  const def = (versionRow?.definition ?? { steps: workflow.steps }) as unknown as { steps: StepDef[] };
  const steps = Array.isArray(def.steps) ? def.steps : [];

  await prisma.workflowRun.update({
    where: { id: runId },
    data: { status: "RUNNING", startedAt: run.startedAt ?? new Date(), error: null },
  });
  await logActivity(run, "STATUS_CHANGED", { to: "RUNNING" }).catch(() => {});

  const outputs: Record<string, Record<string, unknown>> = {};
  // Event/trigger context (leadId, inboxId…) so context-dependent steps resolve.
  const triggerCtx = ((run.trigger ?? {}) as { context?: Record<string, unknown> }).context;
  if (triggerCtx && typeof triggerCtx === "object") {
    outputs.__trigger = triggerCtx as Record<string, unknown>;
  }
  // Resume: rebuild outputs from already-OK steps so retries don't redo work.
  const priorSteps = await prisma.workflowStepRun.findMany({ where: { runId } });
  for (const ps of priorSteps) {
    if ((ps.status === "OK" || ps.status === "SKIPPED") && ps.output && typeof ps.output === "object") {
      outputs[ps.stepId] = ps.output as Record<string, unknown>;
    }
  }
  const doneSteps = new Set(
    priorSteps.filter((ps) => ps.status === "OK" || ps.status === "SKIPPED").map((ps) => ps.stepId),
  );
  for (const step of steps) {
    if (doneSteps.has(step.id)) continue; // idempotent resume
    // Re-check for pause/cancel before every step.
    const fresh = await prisma.workflowRun.findUnique({ where: { id: runId }, select: { status: true } });
    if (!fresh || fresh.status === "PAUSED") return; // resume re-queues via API
    if (TERMINAL_RUN.has(fresh.status)) return;

    const result = await executeStep(run, workflow, step, outputs);
    if (result === "paused" || result === "waiting") return;
    if (result === "retry") {
      const delay = (step.retry?.backoffMs ?? 5000) * ((await currentAttempts(runId, step.id)) || 1);
      await enqueueRunJob(connection, runId, run.organizationId, delay);
      return;
    }
    if (result === "failed") {
      await prisma.workflowRun.update({
        where: { id: runId },
        data: { status: "FAILED", finishedAt: new Date(), error: `Step "${step.id}" failed — downstream steps stopped.` },
      });
      await logActivity(run, "STATUS_CHANGED", { to: "FAILED", step: step.id }).catch(() => {});
      return;
    }
  }

  await prisma.workflowRun.update({
    where: { id: runId },
    data: { status: "COMPLETED", finishedAt: new Date(), error: null },
  });
  await logActivity(run, "STATUS_CHANGED", { to: "COMPLETED" }).catch(() => {});
}

type StepOutcome = "ok" | "skipped" | "failed" | "paused" | "waiting" | "retry";

async function currentAttempts(runId: string, stepId: string): Promise<number> {
  const row = await prisma.workflowStepRun.findUnique({
    where: { runId_stepId: { runId, stepId } },
    select: { attempts: true },
  });
  return row?.attempts ?? 1;
}

async function executeStep(
  run: { id: string; organizationId: string; businessBrainId: string | null },
  workflow: { id: string; businessBrainId: string },
  step: StepDef,
  outputs: Record<string, Record<string, unknown>>,
): Promise<StepOutcome> {
  const cap = getCapability(step.capabilityId);
  const started = Date.now();
  const getOrCreate = () =>
    prisma.workflowStepRun.upsert({
      where: { runId_stepId: { runId: run.id, stepId: step.id } },
      create: { runId: run.id, stepId: step.id, capabilityId: step.capabilityId, status: "RUNNING" },
      update: { status: "RUNNING", error: null },
    });
  const finish = (status: string, patch: Record<string, unknown>) =>
    prisma.workflowStepRun.update({
      where: { runId_stepId: { runId: run.id, stepId: step.id } as never },
      data: { status, durationMs: Date.now() - started, ...patch } as never,
    });

  if (!cap || cap.handler.kind === "unavailable") {
    const row = await getOrCreate();
    await finish("FAILED", { attempts: row.attempts + 1, error: `"${step.capabilityId}" has no working implementation.` });
    return "failed";
  }

  // Condition gate.
  if (step.condition?.trim()) {
    let pass = false;
    try {
      pass = evaluateCondition(step.condition.trim(), outputs);
    } catch {
      pass = false;
    }
    if (!pass) {
      await getOrCreate();
      await finish("SKIPPED", { input: { condition: step.condition } as never });
      return "skipped";
    }
  }

  // Per-step approval gate.
  if (step.approvalRequired) {
    const row = await getOrCreate();
    const approved = await prisma.approvalRequest.findFirst({
      where: {
        organizationId: run.organizationId,
        entityType: "workflow-step",
        entityId: row.id,
        stage: "APPROVED",
      },
    });
    if (!approved) {
      const pending = await prisma.approvalRequest.findFirst({
        where: {
          organizationId: run.organizationId,
          entityType: "workflow-step",
          entityId: row.id,
          stage: { notIn: ["APPROVED", "REJECTED"] as never },
        },
      });
      if (!pending) {
        await prisma.approvalRequest.create({
          data: {
            organizationId: run.organizationId,
            businessBrainId: workflow.businessBrainId,
            entityType: "workflow-step",
            entityId: row.id,
            title: `Approve step "${step.id}" (${cap.name})`,
            stage: "MANAGER_REVIEW" as never,
            snapshot: { runId: run.id, step } as never,
          },
        });
      }
      await finish("WAITING_APPROVAL", { attempts: row.attempts });
      await prisma.workflowRun.update({ where: { id: run.id }, data: { status: "WAITING_APPROVAL" } });
      return "waiting";
    }
  }

  const row = await getOrCreate();
  const maxAttempts = step.retry?.attempts ?? 1;
  try {
    const out = await runHandler(run, workflow, step, cap.handler, outputs);
    await finish("OK", { attempts: row.attempts + 1, input: step.config as never, output: out });
    outputs[step.id] = out;
    return "ok";
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const attempts = row.attempts + 1;
    if (attempts < maxAttempts) {
      // Bounded retry: record the attempt and re-queue this run delayed.
      // The resume path skips already-OK steps, so the retry is idempotent.
      await finish("RUNNING", { attempts, error: msg.slice(0, 500) });
      return "retry";
    }
    await finish("FAILED", { attempts, error: msg.slice(0, 500), input: step.config as never });
    return "failed";
  }
}

// ─── Step handlers ───────────────────────────────────────────────────────────
// http → the same web routes the UI calls (org header + resolved body).
// db   → the same tables the UI writes. No simulated success anywhere.

async function runHandler(
  run: { id: string; organizationId: string; businessBrainId: string | null },
  workflow: { id: string; businessBrainId: string },
  step: StepDef,
  handler: NonNullable<ReturnType<typeof getCapability>>["handler"],
  outputs: Record<string, Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  const cfg = { ...(step.config ?? {}) } as Record<string, unknown>;
  if (handler.kind === "http") {
    const headers = workerHeaders(run.organizationId);
    let path = handler.path;
    for (const [k, template] of Object.entries(handler.pathParams ?? {})) {
      path = path.replace(`[${k}]`, String(resolveRef(template, outputs) ?? ""));
    }
    const body: Record<string, unknown> = { ...cfg };
    if (step.capabilityId === "video.dispatch" || step.capabilityId === "content.schedule") {
      body.scheduledFor = new Date().toISOString();
      body.idempotencyKey = `wf-${run.id}-${step.id}`.slice(0, 128);
    }
    const res = await fetch(`${webBase()}${path}`, { method: handler.method, headers, body: JSON.stringify(body), signal: AbortSignal.timeout(600_000) });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error((data.message as string) ?? (data.error as string) ?? `HTTP ${res.status} from ${path}`);
    }
    return pickOutput(data);
  }

  const op = handler.kind === "db" ? handler.op : "";
  const orgId = run.organizationId;
  const brainId = workflow.businessBrainId;
  switch (op) {
    case "alert.create": {
      const title = typeof cfg.title === "string" && cfg.title.trim() ? cfg.title.trim() : `Workflow: ${workflow.id}`;
      const row = await prisma.alert.create({
        data: {
          organizationId: orgId,
          businessBrainId: brainId,
          title,
          detail: typeof cfg.detail === "string" ? cfg.detail : `Step ${step.id} of run ${run.id}.`,
          severity: typeof cfg.severity === "string" ? cfg.severity : "info",
        },
      });
      return { alertId: row.id };
    }
    case "task.create": {
      const title = typeof cfg.title === "string" ? cfg.title.trim() : "";
      if (!title) throw new Error("Task title is required.");
      const row = await prisma.collaborationTask.create({
        data: {
          organizationId: orgId,
          businessBrainId: brainId,
          title,
          description: typeof cfg.description === "string" ? cfg.description : `From workflow run ${run.id}, step ${step.id}.`,
          priority: (cfg.priority as never) ?? "MEDIUM",
          entityType: "workflow-run",
          entityId: run.id,
        },
      });
      return { taskId: row.id };
    }
    case "approval.request": {
      const title = typeof cfg.title === "string" && cfg.title.trim() ? cfg.title.trim() : `Review step ${step.id}`;
      const row = await prisma.approvalRequest.create({
        data: {
          organizationId: orgId,
          businessBrainId: brainId,
          entityType: "workflow-run",
          entityId: run.id,
          title,
          note: typeof cfg.note === "string" ? cfg.note : null,
          stage: "MANAGER_REVIEW" as never,
          snapshot: { runId: run.id, step: step.id } as never,
        },
      });
      return { approvalId: row.id };
    }
    case "lead.set-status": {
      const leadId = (cfg.leadId as string) ?? ((outputs as Record<string, Record<string, string>>).__trigger?.leadId as string);
      if (!leadId) throw new Error("No lead in trigger context and no leadId configured.");
      await prisma.lead.updateMany({
        where: { id: leadId, organizationId: orgId },
        data: { status: (cfg.status as never) ?? "ENGAGING" },
      });
      return { leadId };
    }
    case "inbox.triage": {
      const inboxId = (cfg.inboxId as string) ?? ((outputs as Record<string, Record<string, string>>).__trigger?.inboxId as string);
      if (!inboxId) throw new Error("No inbox message in trigger context and no inboxId configured.");
      const mode = cfg.mode === "mark-read" ? "READ" : "ARCHIVED";
      await prisma.inboxMessage.updateMany({
        where: { id: inboxId, organizationId: orgId },
        data: { status: mode as never },
      });
      return { inboxId, status: mode };
    }
    case "crm.update": {
      const entity = cfg.entity === "deal" || cfg.entity === "customer" ? cfg.entity : "lead";
      const data = (cfg.data as Record<string, unknown>) ?? {};
      const key = `${entity}Id`;
      const targetId = (cfg.id as string) ?? ((outputs as Record<string, Record<string, string>>).__trigger?.[key] as string);
      if (!targetId) throw new Error(`No ${key} in trigger context and no id configured.`);
      const model = entity === "deal" ? prisma.deal : entity === "customer" ? prisma.customer : prisma.lead;
      await (model as typeof prisma.lead).updateMany({
        where: { id: targetId, organizationId: orgId },
        data: data as Prisma.LeadUpdateInput,
      });
      return { [key]: targetId };
    }
    case "metric.log": {
      const name = typeof cfg.name === "string" ? cfg.name.trim() : "";
      const value = typeof cfg.value === "number" ? cfg.value : Number(cfg.value);
      if (!name || !Number.isFinite(value)) throw new Error("Metric name and numeric value are required.");
      await prisma.marketingHealthSnapshot.create({
        data: {
          organizationId: orgId,
          businessBrainId: brainId,
          composite: Math.round(value),
          rating: "custom",
          weakest: name,
          dimensions: {},
          revenueLast30: 0,
          revenuePrev30: 0,
          roas: 0,
          leadCount: 0,
          leadPrev: 0,
          conversions: 0,
        },
      });
      return { metric: name, value };
    }
    case "webhook.call": {
      const url = typeof cfg.url === "string" ? cfg.url : "";
      if (!/^https:\/\//.test(url)) throw new Error("Webhook URL must be https.");
      const res = await publicFetch(url, {
        method: cfg.method === "PUT" ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId: run.id, stepId: step.id, outputs }),
      });
      if (!res.ok) throw new Error(`Webhook returned HTTP ${res.status}.`);
      return { url, status: res.status };
    }
    case "automation-schedule.create": {
      const prompt = typeof cfg.prompt === "string" ? cfg.prompt.trim() : "";
      if (prompt.length < 10) throw new Error("Schedule prompt needs at least 10 characters.");
      const platforms = Array.isArray(cfg.platforms) && cfg.platforms.length > 0 ? cfg.platforms : ["TikTok"];
      const row = await prisma.automationSchedule.create({
        data: {
          organizationId: orgId,
          businessBrainId: brainId,
          name: `Workflow ${workflow.id} → ${step.id}`,
          prompt,
          style: typeof cfg.style === "string" ? cfg.style : "Natural",
          platforms: platforms as never,
          accountIds: Array.isArray(cfg.accountIds) ? (cfg.accountIds as string[]) : [],
          caption: typeof cfg.caption === "string" ? cfg.caption : null,
          hashtags: Array.isArray(cfg.hashtags) ? (cfg.hashtags as string[]) : [],
          recurrence: typeof cfg.recurrence === "string" ? cfg.recurrence : "HOURLY",
          durationSeconds: typeof cfg.durationSeconds === "number" ? cfg.durationSeconds : 15,
          startAt: new Date(),
          nextRunAt: new Date(),
          enabled: true,
        },
      });
      return { scheduleId: row.id };
    }
    default:
      throw new Error(`Unknown db operation "${op}".`);
  }
}

function resolveRef(template: string, outputs: Record<string, Record<string, unknown>>): unknown {
  if (!template.startsWith("from:")) return template;
  const [, stepId, field] = template.slice("from:".length).split(".");
  const out = outputs[stepId];
  if (!out) return undefined;
  return field ? out[field] : out;
}

function pickOutput(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ok: true };
  for (const key of ["assetId", "id", "targetId", "scheduleId", "taskId", "alertId", "caption", "url"]) {
    if (data[key] !== undefined) out[key] = data[key];
  }
  const nested = data.asset as Record<string, unknown> | undefined;
  if (nested && typeof nested === "object" && nested.id !== undefined) out.assetId = nested.id;
  return out;
}
