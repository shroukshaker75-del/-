import { z } from "zod";

// ─── Shared capability + workflow vocabulary ─────────────────────────────────
// Single source of truth for the Automation Builder (Steps 1–4), Ask AI
// proposals, and the workflow worker. Steps never keep their own service lists.

export const CapabilityStatusSchema = z.enum(["live", "partial", "unavailable"]);
export type CapabilityStatus = z.infer<typeof CapabilityStatusSchema>;

export const CapabilityCategorySchema = z.enum([
  "create",
  "publish",
  "analyze",
  "advertise",
  "engage",
  "organize",
  "integrate",
]);
export type CapabilityCategory = z.infer<typeof CapabilityCategorySchema>;

/** How the workflow worker executes one step of this capability. */
export const HandlerSchema = z.discriminatedUnion("kind", [
  // Call an existing web route (same contract the UI uses — no duplication).
  z.object({
    kind: z.literal("http"),
    method: z.enum(["POST"]),
    path: z.string().min(1),
    /** Template for path params, e.g. { reelId: "from:video.generate.assetId" }. */
    pathParams: z.record(z.string(), z.string()).optional(),
    /** Maps step config + prior outputs into the request body. */
    body: z.record(z.string(), z.string()).optional(),
  }),
  // Direct Prisma write performed by the worker (alerts, tasks, CRM…).
  z.object({ kind: z.literal("db"), op: z.string().min(1) }),
  // No working implementation — builder shows it disabled with the reason.
  z.object({ kind: z.literal("unavailable"), reason: z.string().min(1) }),
]);
export type StepHandler = z.infer<typeof HandlerSchema>;

export const RequirementSchema = z.object({
  kind: z.enum(["social-account", "platform-token", "env", "credits", "business-brain"]),
  /** Platform code for account/token requirements (TIKTOK, INSTAGRAM…). */
  platform: z.string().optional(),
  /** Env var name for env requirements. */
  key: z.string().optional(),
  label: z.string().min(1),
});
export type CapabilityRequirement = z.infer<typeof RequirementSchema>;

export const CapabilitySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: CapabilityCategorySchema,
  status: CapabilityStatusSchema,
  /** Why partial/unavailable — shown verbatim in the builder. */
  statusNote: z.string().optional(),
  description: z.string().min(1),
  /** Output refs this step makes available, e.g. "content-asset". */
  produces: z.array(z.string()).default([]),
  /** Input refs this step needs, e.g. "prompt", "content-asset". */
  consumes: z.array(z.string()).default([]),
  requires: z.array(RequirementSchema).default([]),
  /** Credit feature key for cost estimation (creditCostForFeature). */
  creditsFeature: z.string().optional(),
  handler: HandlerSchema,
  /** Capability ids that cannot be combined with this one. */
  incompatibleWith: z.array(z.string()).default([]),
  /** Capability ids auto-added when this one is selected. */
  autoInclude: z.array(z.string()).default([]),
});
export type CapabilityDef = z.infer<typeof CapabilitySchema>;

// ─── Triggers ────────────────────────────────────────────────────────────────

export const TriggerKindSchema = z.enum([
  "manual",
  "once",
  "hourly",
  "daily",
  "weekly",
  "monthly",
  "custom-dates",
  "event",
]);
export type TriggerKind = z.infer<typeof TriggerKindSchema>;

/** Event names actually fired by workers (worker-automation.ts helpers). */
export const WORKFLOW_EVENTS = [
  "LEAD_CREATED",
  "INBOX_LEAD",
  "INBOX_SPAM",
  "EXPERIMENT_COMPLETED",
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
] as const;

export const WorkflowTriggerSchema = z.object({
  kind: TriggerKindSchema,
  /** For kind=event: one of WORKFLOW_EVENTS. */
  event: z.string().optional(),
  /** ISO datetime for once/hourly/daily/weekly/monthly start. */
  startAt: z.string().optional(),
  /** ISO datetimes for custom-dates. */
  dates: z.array(z.string()).max(24).optional(),
});
export type WorkflowTrigger = z.infer<typeof WorkflowTriggerSchema>;

// ─── Shared workflow draft (builder ↔ API ↔ Ask AI ↔ worker) ─────────────────

export const WorkflowStepSchema = z.object({
  id: z.string().min(1).max(64),
  capabilityId: z.string().min(1),
  /** Validated against the capability's configSchema. */
  config: z.record(z.string(), z.unknown()).default({}),
  /** JS expression over prior step outputs, e.g. `steps[0].ok === true`. */
  condition: z.string().max(500).optional(),
  /** Step requires an approved ApprovalRequest before running. */
  approvalRequired: z.boolean().optional(),
  retry: z
    .object({
      attempts: z.number().int().min(1).max(10).default(3),
      backoffMs: z.number().int().min(100).max(60_000).default(5000),
    })
    .optional(),
});
export type WorkflowStep = z.infer<typeof WorkflowStepSchema>;

export const WorkflowDraftSchema = z.object({
  name: z.string().trim().min(1).max(120),
  goal: z.string().trim().max(500).optional().or(z.literal("")),
  steps: z.array(WorkflowStepSchema).min(1).max(20),
  trigger: WorkflowTriggerSchema,
  /** Pause the whole workflow unless this approval is granted. */
  launchApprovalRequired: z.boolean().optional(),
  /** Max AI credits the workflow may consume per run. */
  maxCreditsPerRun: z.number().int().min(0).optional(),
});
export type WorkflowDraft = z.infer<typeof WorkflowDraftSchema>;
