import { prisma, Prisma } from "@ai-marketing-os/db";
import {
  applyDecision,
  flowStatus,
  nextVersionNumber,
  extractMentions,
  resolveMentions,
  sortTasks,
  summarizeTasks,
  type WorkflowKind,
  type ApprovalActorName,
  type ApprovalStageName,
  type TaskPriorityName,
  type TaskStatusName,
  type MentionRow,
} from "@ai-marketing-os/domain";
import { getBusinessBrain } from "@/features/business-brain/server/brain";

// Features 60–61: approval workflow + collaboration orchestration (web layer).
// Domain owns the transition matrix; this file only moves data through Prisma,
// best-effort syncing entity approval status as the workflow advances.

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

// ─── F60: Approval workflow ──────────────────────────────────────────────────

export interface SubmitApprovalInput {
  organizationId: string;
  entityType: string;
  entityId: string;
  title: string;
  snapshot?: unknown;
  workflow?: WorkflowKind;
  requestedById?: string | null;
  assignedReviewerId?: string | null;
  clientName?: string | null;
  clientEmail?: string | null;
  note?: string | null;
  dueAt?: Date | null;
}

/** Best-effort: keep an entity's ApprovalStatus in sync with the workflow. */
const entityStatusUpdaters: Record<
  string,
  (organizationId: string, id: string, status: ApprovalStatusString) => Promise<unknown>
> = {
  content_asset: (organizationId, id, status) =>
    prisma.contentAsset.update({
      where: { id, organizationId },
      data: {
        status,
        // Keep the card's "Approved <date>" line truthful when approval came
        // from the Approval Center rather than /api/content/:id/approve.
        ...(status === "APPROVED" ? { approvedAt: new Date() } : {}),
      },
    }),
  content_batch: (organizationId, id, status) =>
    prisma.contentBatch.update({ where: { id, organizationId }, data: { status } }),
  strategy: (organizationId, id, status) =>
    prisma.marketingStrategy.update({ where: { id, organizationId }, data: { status } }),
  calendar: (organizationId, id, status) =>
    prisma.contentCalendar.update({ where: { id, organizationId }, data: { status } }),
};

type ApprovalStatusString =
  | "DRAFT"
  | "IN_REVIEW"
  | "APPROVED"
  | "SCHEDULED"
  | "PUBLISHING"
  | "PUBLISHED"
  | "SUPERSEDED";

export async function setEntityApprovalStatus(
  organizationId: string,
  entityType: string,
  entityId: string,
  status: ApprovalStatusString,
): Promise<void> {
  const updater = entityStatusUpdaters[entityType];
  if (!updater) return;
  try {
    await updater(organizationId, entityId, status);
  } catch {
    // Entity may not exist / model mismatch — best-effort by design.
  }
}

export interface ApprovalListFilters {
  stage?: ApprovalStageName;
  workflow?: WorkflowKind;
  entityType?: string;
  assignedTo?: string;
}

export async function listApprovalRequests(
  organizationId: string,
  filters: ApprovalListFilters = {},
) {
  const where = Prisma.validator<Prisma.ApprovalRequestWhereInput>()({
    organizationId,
    ...(filters.stage ? { stage: filters.stage } : {}),
    ...(filters.workflow ? { workflow: filters.workflow } : {}),
    ...(filters.entityType ? { entityType: filters.entityType } : {}),
    ...(filters.assignedTo
      ? { assignedReviewerId: filters.assignedTo }
      : {}),
  });
  const rows = await prisma.approvalRequest.findMany({
    where,
    include: {
      requestedBy: { select: { id: true, name: true, email: true } },
      assignedReviewer: { select: { id: true, name: true, email: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((r) => ({
    ...r,
    flow: flowStatus(r.stage, r.workflow),
  }));
}

export async function getApprovalRequest(organizationId: string, id: string) {
  const row = await prisma.approvalRequest.findFirst({
    where: { id, organizationId },
    include: {
      requestedBy: { select: { id: true, name: true, email: true } },
      assignedReviewer: { select: { id: true, name: true, email: true } },
    },
  });
  return row ? { ...row, flow: flowStatus(row.stage, row.workflow) } : null;
}

export async function submitForApproval(input: SubmitApprovalInput) {
  const brain = await getBusinessBrain(input.organizationId);
  if (!brain) throw new Error("Business brain not found for this organization");
  await assertOwnedEntity(input.organizationId, input.entityType, input.entityId);
  if (input.assignedReviewerId) await assertMember(input.organizationId, input.assignedReviewerId);

  // One open request per entity. Without this guard, clicking "Submit for
  // approval" twice (or from both Content Studio and Approval Center) created
  // duplicate workflows that reviewers then advanced independently.
  const alreadyOpen = await prisma.approvalRequest.findFirst({
    where: {
      organizationId: input.organizationId,
      entityType: input.entityType,
      entityId: input.entityId,
      stage: { notIn: ["APPROVED", "SCHEDULED", "REJECTED"] },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, stage: true },
  });
  if (alreadyOpen) {
    throw new Error(
      `An approval request is already open for this item (${alreadyOpen.stage.replaceAll("_", " ").toLowerCase()}).`,
    );
  }

  const workflow: WorkflowKind = input.workflow ?? "AGENCY";
  const isAgency = workflow === "AGENCY";
  const request = await prisma.approvalRequest.create({
    data: {
      organizationId: input.organizationId,
      businessBrainId: brain.id,
      entityType: input.entityType,
      entityId: input.entityId,
      title: input.title,
      snapshot: input.snapshot ? toJson(input.snapshot) : undefined,
      workflow,
      requestedById: input.requestedById ?? undefined,
      assignedReviewerId: input.assignedReviewerId ?? undefined,
      clientName: isAgency ? input.clientName : null,
      clientEmail: isAgency ? input.clientEmail : null,
      note: input.note,
      dueAt: input.dueAt,
      submittedAt: new Date(),
    },
  });
  await Promise.all([
    setEntityApprovalStatus(input.organizationId, input.entityType, input.entityId, "IN_REVIEW"),
    logActivity({
      organizationId: input.organizationId,
      businessBrainId: brain.id,
      userId: input.requestedById ?? undefined,
      entityType: input.entityType,
      entityId: input.entityId,
      action: "SUBMITTED",
      detail: { approvalId: request.id, title: input.title, workflow },
    }),
  ]);
  return request;
}

export interface AdvanceApprovalInput {
  actor: ApprovalActorName;
  approved: boolean;
  userId?: string | null;
  note?: string | null;
  scheduledFor?: Date | null;
}

export async function advanceApprovalById(
  organizationId: string,
  id: string,
  input: AdvanceApprovalInput,
) {
  const existing = await prisma.approvalRequest.findFirst({
    where: { id, organizationId },
  });
  if (!existing) throw new Error("Approval request not found");

  const transition = applyDecision({
    actor: input.actor,
    approved: input.approved,
    workflow: existing.workflow,
    currentStage: existing.stage,
  });

  const now = new Date();
  const data: Prisma.ApprovalRequestUpdateInput = {
    stage: transition.to,
    note: input.note ?? existing.note,
  };
  if (input.actor === "MANAGER") {
    data.managerApproved = input.approved;
    data.managerReviewedAt = now;
  }
  if (input.actor === "CLIENT") {
    data.clientApproved = input.approved;
    data.clientReviewedAt = now;
  }
  if (transition.to === "APPROVED") data.approvedAt = now;
  if (transition.to === "SCHEDULED") {
    data.scheduledAt = now;
    if (input.scheduledFor) data.scheduledFor = input.scheduledFor;
  }

  const updated = await prisma.approvalRequest.update({
    where: { id },
    data,
    include: {
      requestedBy: { select: { id: true, name: true, email: true } },
      assignedReviewer: { select: { id: true, name: true, email: true } },
    },
  });

  const entityStatus =
    transition.to === "SCHEDULED"
      ? ("SCHEDULED" as ApprovalStatusString)
      : transition.to === "APPROVED"
        ? ("APPROVED" as ApprovalStatusString)
        : transition.to === "REJECTED"
          ? ("DRAFT" as ApprovalStatusString)
          : undefined;

  const activityAction = (transition.to === "REJECTED" ? "REJECTED"
    : transition.to === "SCHEDULED" ? "SCHEDULED"
    : transition.to === "APPROVED" ? "APPROVED"
    : "STATUS_CHANGED") as ActivityActionString;

  await Promise.all([
    entityStatus ? setEntityApprovalStatus(organizationId, existing.entityType, existing.entityId, entityStatus) : Promise.resolve(),
    logActivity({
      organizationId,
      businessBrainId: existing.businessBrainId,
      userId: input.userId ?? undefined,
      entityType: existing.entityType,
      entityId: existing.entityId,
      action: activityAction,
      detail: {
        approvalId: id,
        actor: input.actor,
        to: transition.to,
        note: input.note,
      },
    }),
  ]);

  return { ...updated, flow: flowStatus(updated.stage, updated.workflow) };
}

export async function assignApprovalReviewer(
  organizationId: string,
  id: string,
  reviewerId: string | null,
) {
  const existing = await prisma.approvalRequest.findFirst({
    where: { id, organizationId },
  });
  if (!existing) throw new Error("Approval request not found");
  if (reviewerId) await assertMember(organizationId, reviewerId);
  const updated = await prisma.approvalRequest.update({
    where: { id, organizationId },
    data: { assignedReviewerId: reviewerId },
  });
  await logActivity({
    organizationId,
    businessBrainId: existing.businessBrainId,
    entityType: existing.entityType,
    entityId: existing.entityId,
    action: "ASSIGNED",
    detail: { approvalId: id, reviewerId },
  });
  return updated;
}

export async function deleteApprovalRequest(organizationId: string, id: string) {
  const existing = await prisma.approvalRequest.findFirst({
    where: { id, organizationId },
  });
  if (!existing) throw new Error("Approval request not found");
  await prisma.approvalRequest.update({ where: { id, organizationId }, data: { stage: "REJECTED" } });
  return { ok: true };
}

// ─── F61: activity + versions ────────────────────────────────────────────────

type ActivityActionString =
  | "CREATED"
  | "UPDATED"
  | "STATUS_CHANGED"
  | "VERSIONED"
  | "SUBMITTED"
  | "APPROVED"
  | "REJECTED"
  | "SCHEDULED"
  | "COMMENTED"
  | "ASSIGNED"
  | "TASK_COMPLETED"
  | "PUBLISHED";

export interface LogActivityInput {
  organizationId: string;
  businessBrainId: string;
  userId?: string;
  entityType: string;
  entityId: string;
  action: ActivityActionString;
  detail?: unknown;
}

export async function logActivity(input: LogActivityInput) {
  return prisma.activityLog.create({
    data: {
      organizationId: input.organizationId,
      businessBrainId: input.businessBrainId,
      userId: input.userId,
      entityType: input.entityType,
      entityId: input.entityId,
      action: input.action,
      detail: input.detail ? toJson(input.detail) : undefined,
    },
  });
}

export async function listOrgActivity(organizationId: string, limit = 50) {
  return prisma.activityLog.findMany({
    where: { organizationId },
    include: { user: { select: { id: true, name: true, email: true } } },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
}

export async function listEntityActivity(
  organizationId: string,
  entityType: string,
  entityId: string,
) {
  return prisma.activityLog.findMany({
    where: { organizationId, entityType, entityId },
    include: { user: { select: { id: true, name: true, email: true } } },
    orderBy: { createdAt: "asc" },
  });
}

export interface SnapshotVersionInput {
  organizationId: string;
  entityType: string;
  entityId: string;
  createdById?: string | null;
  snapshot: unknown;
  reason?: string | null;
}

export async function createEntityVersion(input: SnapshotVersionInput) {
  const brain = await getBusinessBrain(input.organizationId);
  if (!brain) throw new Error("Business brain not found");
  const existing = await prisma.entityVersion.aggregate({
    where: { organizationId: input.organizationId, entityType: input.entityType, entityId: input.entityId },
    _max: { version: true },
  });
  const version = nextVersionNumber(
    existing._max.version ? [{ version: existing._max.version }] : [],
  );
  const created = await prisma.entityVersion.create({
    data: {
      organizationId: input.organizationId,
      businessBrainId: brain.id,
      entityType: input.entityType,
      entityId: input.entityId,
      createdById: input.createdById ?? undefined,
      version,
      snapshot: toJson(input.snapshot),
      reason: input.reason,
    },
  });
  await logActivity({
    organizationId: input.organizationId,
    businessBrainId: brain.id,
    userId: input.createdById ?? undefined,
    entityType: input.entityType,
    entityId: input.entityId,
    action: "VERSIONED",
    detail: { version, reason: input.reason },
  });
  return created;
}

export async function listEntityVersions(
  organizationId: string,
  entityType: string,
  entityId: string,
) {
  return prisma.entityVersion.findMany({
    where: { organizationId, entityType, entityId },
    orderBy: { version: "desc" },
  });
}

// ─── F61: tasks + assignments ────────────────────────────────────────────────

export interface CreateTaskInput {
  organizationId: string;
  createdById?: string | null;
  assigneeId?: string | null;
  entityType?: string;
  entityId?: string;
  title: string;
  description?: string | null;
  priority?: TaskPriorityName;
  dueAt?: Date | null;
}

export async function createTask(input: CreateTaskInput) {
  const brain = await getBusinessBrain(input.organizationId);
  if (!brain) throw new Error("Business brain not found");
  const task = await prisma.collaborationTask.create({
    data: {
      organizationId: input.organizationId,
      businessBrainId: brain.id,
      createdById: input.createdById ?? undefined,
      assigneeId: input.assigneeId ?? undefined,
      entityType: input.entityType,
      entityId: input.entityId,
      title: input.title,
      description: input.description,
      priority: input.priority ?? "MEDIUM",
      dueAt: input.dueAt,
    },
  });
  await logActivity({
    organizationId: input.organizationId,
    businessBrainId: brain.id,
    userId: input.createdById ?? undefined,
    entityType: input.entityType ?? "collaboration_task",
    entityId: input.entityId ?? task.id,
    action: "CREATED",
    detail: { taskId: task.id, title: input.title, assigneeId: input.assigneeId },
  });
  return task;
}

export interface TaskListFilters {
  assigneeId?: string;
  status?: TaskStatusName;
  entityType?: string;
  entityId?: string;
}

export async function listTasks(organizationId: string, filters: TaskListFilters = {}) {
  const where = Prisma.validator<Prisma.CollaborationTaskWhereInput>()({
    organizationId,
    ...(filters.assigneeId ? { assigneeId: filters.assigneeId } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.entityType ? { entityType: filters.entityType } : {}),
    ...(filters.entityId ? { entityId: filters.entityId } : {}),
  });
  const rows = await prisma.collaborationTask.findMany({
    where,
    include: {
      createdBy: { select: { id: true, name: true } },
      assignee: { select: { id: true, name: true, email: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  const sorted = sortTasks(rows);
  return { tasks: sorted, stats: summarizeTasks(rows) };
}

export interface UpdateTaskInput {
  status?: TaskStatusName;
  assigneeId?: string | null;
  title?: string;
  description?: string | null;
  priority?: TaskPriorityName;
  dueAt?: Date | null;
  completedAt?: Date | null;
}

export async function updateTask(organizationId: string, id: string, input: UpdateTaskInput) {
  const existing = await prisma.collaborationTask.findFirst({ where: { id, organizationId } });
  if (!existing) throw new Error("Task not found");
  const data: Prisma.CollaborationTaskUpdateInput = {
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.assigneeId !== undefined ? { assigneeId: input.assigneeId } : {}),
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.description !== undefined ? { description: input.description } : {}),
    ...(input.priority !== undefined ? { priority: input.priority } : {}),
    ...(input.dueAt !== undefined ? { dueAt: input.dueAt } : {}),
  };
  if (input.status === "DONE" && !existing.completedAt) data.completedAt = new Date();
  if (input.status && input.status !== "DONE") data.completedAt = null;
  const updated = await prisma.collaborationTask.update({ where: { id }, data });
  await logActivity({
    organizationId,
    businessBrainId: existing.businessBrainId,
    entityType: existing.entityType ?? "collaboration_task",
    entityId: existing.entityId ?? existing.id,
    action: input.status === "DONE" ? "TASK_COMPLETED" : "STATUS_CHANGED",
    detail: { taskId: id, status: input.status, assigneeId: input.assigneeId },
  });
  return updated;
}

export async function deleteTask(organizationId: string, id: string) {
  const existing = await prisma.collaborationTask.findFirst({ where: { id, organizationId } });
  if (!existing) throw new Error("Task not found");
  await prisma.collaborationTask.delete({ where: { id } });
  return { ok: true };
}

// ─── F61: comments + mentions ────────────────────────────────────────────────

export interface CreateCommentInput {
  organizationId: string;
  authorId?: string | null;
  entityType: string;
  entityId: string;
  body: string;
  parentId?: string;
}

export async function createComment(input: CreateCommentInput) {
  const brain = await getBusinessBrain(input.organizationId);
  if (!brain) throw new Error("Business brain not found");
  await assertOwnedEntity(input.organizationId, input.entityType, input.entityId);
  if (input.parentId && !await prisma.comment.findFirst({ where: { id: input.parentId, organizationId: input.organizationId, entityType: input.entityType, entityId: input.entityId } })) throw new Error("Parent comment forbidden");
  const mentions = extractMentions(input.body);
  const users = await prisma.user.findMany({
    where: {
      organizations: { some: { organizationId: input.organizationId } },
    },
    select: { id: true, name: true, email: true },
  });
  const resolved: MentionRow[] = resolveMentions(mentions, users);
  const comment = await prisma.comment.create({
    data: {
      organizationId: input.organizationId,
      businessBrainId: brain.id,
      authorId: input.authorId,
      entityType: input.entityType,
      entityId: input.entityId,
      body: input.body,
      parentId: input.parentId,
      mentions: resolved.length > 0 ? toJson(resolved) : undefined,
    },
    include: { author: { select: { id: true, name: true, email: true } } },
  });
  await logActivity({
    organizationId: input.organizationId,
    businessBrainId: brain.id,
    userId: input.authorId ?? undefined,
    entityType: input.entityType,
    entityId: input.entityId,
    action: "COMMENTED",
    detail: { commentId: comment.id, mentions: resolved },
  });
  return comment;
}

export async function listCommentsForEntity(
  organizationId: string,
  entityType: string,
  entityId: string,
) {
  return prisma.comment.findMany({
    where: { organizationId, entityType, entityId },
    include: { author: { select: { id: true, name: true, email: true } } },
    orderBy: { createdAt: "asc" },
  });
}

export async function deleteComment(organizationId: string, id: string) {
  const existing = await prisma.comment.findFirst({ where: { id, organizationId } });
  if (!existing) throw new Error("Comment not found");
  await prisma.comment.delete({ where: { id } });
  return { ok: true };
}
async function assertMember(organizationId: string, userId: string) {
  if (!await prisma.userOrganization.findUnique({ where: { userId_organizationId: { userId, organizationId } } })) throw new Error("Reviewer forbidden");
}
async function assertOwnedEntity(organizationId: string, type: string, id: string) {
  const where = { id, organizationId };
  const row = type === "content_asset" ? await prisma.contentAsset.findFirst({where})
    : type === "content_batch" ? await prisma.contentBatch.findFirst({where})
    : type === "strategy" ? await prisma.marketingStrategy.findFirst({where})
    : type === "calendar" ? await prisma.contentCalendar.findFirst({where})
    : null;
  if (!row) throw new Error("Entity unavailable in this workspace");
}
