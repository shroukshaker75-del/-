// Feature 60: Approval workflow engine — AI Draft → Manager → Client →
// Approved → Scheduled. Pure, deterministic transition logic so the API layer
// (and tests) can reason about exactly who may move a request to which stage.

export type WorkflowKind = "INTERNAL" | "AGENCY";
export type ApprovalStageName =
  | "AI_DRAFT"
  | "MANAGER_REVIEW"
  | "CLIENT_REVIEW"
  | "APPROVED"
  | "SCHEDULED"
  | "REJECTED";
export type ApprovalActorName = "MANAGER" | "CLIENT" | "SYSTEM";

/** Happy-path stages (REJECTED is the side branch, terminal either way). */
export const AGENCY_STAGES: ApprovalStageName[] = [
  "AI_DRAFT",
  "MANAGER_REVIEW",
  "CLIENT_REVIEW",
  "APPROVED",
  "SCHEDULED",
];

export const INTERNAL_STAGES: ApprovalStageName[] = [
  "AI_DRAFT",
  "MANAGER_REVIEW",
  "APPROVED",
  "SCHEDULED",
];

export const TERMINAL_STAGES: ReadonlySet<ApprovalStageName> = new Set([
  "SCHEDULED",
  "REJECTED",
]);

export function workflowStages(workflow: WorkflowKind): ApprovalStageName[] {
  return workflow === "AGENCY" ? AGENCY_STAGES : INTERNAL_STAGES;
}

/** Position of a (happy-path) stage in a workflow; REJECTED = -1. */
export function stageIndex(stage: ApprovalStageName, workflow: WorkflowKind): number {
  if (stage === "REJECTED") return -1;
  return workflowStages(workflow).indexOf(stage);
}

export interface ApprovalDecision {
  actor: ApprovalActorName;
  approved: boolean;
  workflow: WorkflowKind;
  currentStage: ApprovalStageName;
}

export interface ApprovalTransition {
  to: ApprovalStageName;
  /** Human-readable label for activity logs / UI. */
  label: string;
}

/**
 * A request may leave REJECTED/SCHEDULED only via a fresh submission. Every
 * other advance must pair the right actor with the right stage: manager owns
 * MANAGER_REVIEW, client owns CLIENT_REVIEW, only the scheduler (SYSTEM) moves
 * an APPROVED request to SCHEDULED.
 */
export function canTransition(d: ApprovalDecision): boolean {
  if (TERMINAL_STAGES.has(d.currentStage)) return false;
  if (!d.approved) return true;
  switch (d.currentStage) {
    case "AI_DRAFT":
      return d.actor === "MANAGER" || d.actor === "SYSTEM";
    case "MANAGER_REVIEW":
      return d.actor === "MANAGER";
    case "CLIENT_REVIEW":
      return d.actor === "CLIENT";
    case "APPROVED":
      return d.actor === "SYSTEM";
    default:
      return false;
  }
}

export function applyDecision(d: ApprovalDecision): ApprovalTransition {
  if (!canTransition(d)) {
    throw new Error(
      `Illegal approval transition: ${d.actor} ${d.approved ? "approving" : "rejecting"} at ${d.currentStage} in ${d.workflow} workflow`,
    );
  }
  if (!d.approved) {
    return {
      to: "REJECTED",
      label: `${d.actor} requested changes at ${stageLabel(d.currentStage)}`,
    };
  }
  switch (d.currentStage) {
    case "AI_DRAFT":
      return { to: "MANAGER_REVIEW", label: "Draft submitted for manager review" };
    case "MANAGER_REVIEW":
      return d.workflow === "AGENCY"
        ? { to: "CLIENT_REVIEW", label: "Manager approved — sent to client review" }
        : { to: "APPROVED", label: "Manager approved" };
    case "CLIENT_REVIEW":
      return { to: "APPROVED", label: "Client approved" };
    case "APPROVED":
      return { to: "SCHEDULED", label: "Approved content scheduled" };
    default:
      throw new Error(`Cannot advance from terminal stage ${d.currentStage}`);
  }
}

export function stageLabel(stage: ApprovalStageName): string {
  switch (stage) {
    case "AI_DRAFT":
      return "AI Draft";
    case "MANAGER_REVIEW":
      return "Manager Review";
    case "CLIENT_REVIEW":
      return "Client Review";
    case "APPROVED":
      return "Approved";
    case "SCHEDULED":
      return "Scheduled";
    case "REJECTED":
      return "Revision Requested";
  }
}

/** Who the workflow is waiting on right now (drives inbox + status chips). */
export function nextActor(stage: ApprovalStageName, workflow: WorkflowKind): ApprovalActorName | "NONE" {
  if (TERMINAL_STAGES.has(stage)) return "NONE";
  switch (stage) {
    case "AI_DRAFT":
      return workflow === "AGENCY" ? "MANAGER" : "MANAGER";
    case "MANAGER_REVIEW":
      return "MANAGER";
    case "CLIENT_REVIEW":
      return "CLIENT";
    case "APPROVED":
      return "SYSTEM";
    default:
      return "NONE";
  }
}

export type StageTickState = "done" | "current" | "pending" | "rejected";

export interface ApprovalFlowStatus {
  /** One tick per workflow stage, in order. */
  stages: { name: ApprovalStageName; label: string; state: StageTickState }[];
  /** True when the request reached APPROVED or SCHEDULED. */
  completed: boolean;
  rejected: boolean;
  nextActor: ApprovalActorName | "NONE";
}

export function flowStatus(stage: ApprovalStageName, workflow: WorkflowKind): ApprovalFlowStatus {
  const happy = workflowStages(workflow);
  const idx = stageIndex(stage, workflow);
  const rejected = stage === "REJECTED";
  const currentTarget = rejected ? happy.length - 1 : Math.min(Math.max(idx, 0), happy.length - 1);
  const ticks: ApprovalFlowStatus["stages"] = happy.map((name, i) => {
    let state: StageTickState;
    if (rejected) {
      state = i < currentTarget ? "done" : "pending";
      if (i === currentTarget) state = "rejected";
    } else if (i < idx) state = "done";
    else if (i === idx) state = "current";
    else state = "pending";
    return { name, label: stageLabel(name), state };
  });
  if (rejected) ticks[currentTarget] = { ...ticks[currentTarget], state: "rejected" };
  return {
    stages: ticks,
    completed: stage === "APPROVED" || stage === "SCHEDULED",
    rejected,
    nextActor: nextActor(stage, workflow),
  };
}

/** Entities that can ride the approval workflow (types + labels for UI). */
export const APPROVAL_ENTITY_TYPES = [
  "content_asset",
  "content_batch",
  "strategy",
  "campaign",
  "ad_creative",
  "email",
  "landing_page",
  "calendar",
  "experiment",
] as const;

export type ApprovalEntityType = (typeof APPROVAL_ENTITY_TYPES)[number];

export const APPROVAL_ENTITY_LABELS: Record<ApprovalEntityType, string> = {
  content_asset: "Content Asset",
  content_batch: "Content Batch",
  strategy: "Strategy",
  campaign: "Campaign",
  ad_creative: "Ad Creative",
  email: "Email",
  landing_page: "Landing Page",
  calendar: "Calendar",
  experiment: "Experiment",
};

export function entityTypeLabel(type: string): string {
  return APPROVAL_ENTITY_LABELS[type as ApprovalEntityType] ?? type;
}