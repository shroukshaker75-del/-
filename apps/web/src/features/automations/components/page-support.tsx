"use client";


import "react";

import "next/link";

import { ArrowRight } from "lucide-react";

import { getCapability } from "@ai-marketing-os/domain/capabilities";

import "@/components/EmptyState";

import "@/features/workspace/hooks/selection";

import "@/shared/utils";

import "./preset-icons";

import "./RecurringAutopilot";

import "./WorkflowBuilder";


export interface WorkflowRow {
  id: string;
  name: string;
  goal?: string | null;
  status: string;
  version: number;
  trigger: { kind: "manual" | "once" | "hourly" | "daily" | "weekly" | "monthly" | "custom-dates" | "event"; event?: string };
  steps: { id: string; capabilityId: string; config?: Record<string, unknown>; condition?: string; approvalRequired?: boolean; retry?: { attempts?: number; backoffMs?: number } }[];
  launchApprovalRequired?: boolean;
  maxCreditsPerRun?: number | null;
  nextRunAt?: string | null;
  _count?: { runs: number };
  runs?: { id: string; status: string; createdAt: string }[];
}


export interface WorkflowRunRow {
  id: string;
  status: string;
  error?: string | null;
  createdAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  workflow: { id: string; name: string };
  steps: { id: string; stepId: string; capabilityId: string; status: string; error?: string | null }[];
}


export interface RuleRun {
  id: string;
  status: string;
  detail?: string | null;
  createdAt: string;
}


export interface Rule {
  id: string;
  name: string;
  trigger: string;
  action: string;
  enabled: boolean;
  runCount: number;
  lastRunAt?: string | null;
  config?: Record<string, unknown> | null;
  runs?: RuleRun[];
}


export interface RuleTestResult {
  status: string;
  detail: string;
}


export interface Readiness {
  activeSocialAccounts: number;
  publishTargets: number;
  leads: number;
  inboxMessages: number;
}


export const WORKER_ONLY_ACTIONS = new Set([
  "CALL_WEBHOOK",
  "RUN_AI_AGENT",
  "GENERATE_CONTENT",
  "PUBLISH_CONTENT",
  "UPDATE_CRM",
  "LOG_METRIC",
]);


/** Promised by the catalog, but not implemented for simple rules. */
export const UNAVAILABLE_ACTIONS = new Set(["RUN_AI_AGENT", "GENERATE_CONTENT"]);


export const WORKER_TRIGGERS = new Set([
  "DAILY_SCHEDULED",
  "HOURLY_SCHEDULED",
  "WEEKLY_SCHEDULED",
  "MONTHLY_SCHEDULED",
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
]);


export const LEAD_STATUSES = ["NEW", "ENGAGING", "QUALIFIED", "LOST"] as const;

export const SEVERITIES = ["info", "warning", "critical"] as const;


export function needsWorker(trigger: string, action: string): boolean {
  if (UNAVAILABLE_ACTIONS.has(action)) return false;
  return WORKER_TRIGGERS.has(trigger) || WORKER_ONLY_ACTIONS.has(action);
}


export const LEAD_TRIGGERS = new Set(["LEAD_CREATED"]);

export const INBOX_TRIGGERS = new Set(["INBOX_LEAD", "INBOX_SPAM"]);


/** Warn before saving a rule that can never do anything for this trigger. */
export function compatibilityWarning(trigger: string, action: string): string | null {
  if (UNAVAILABLE_ACTIONS.has(action)) {
    return "This action is not implemented for rules. Use a Workflow step (content.generate or ai.agent-run) instead.";
  }
  if (action === "SET_LEAD_STATUS" && !LEAD_TRIGGERS.has(trigger)) {
    return "SET_LEAD_STATUS needs a LEAD_CREATED trigger. INBOX_LEAD carries a message, not a lead, so this rule would be skipped.";
  }
  if ((action === "ARCHIVE_INBOX" || action === "MARK_INBOX_READ") && !INBOX_TRIGGERS.has(trigger)) {
    return "This action needs an inbox trigger (INBOX_LEAD or INBOX_SPAM); otherwise there is no message to update.";
  }
  if (action === "PUBLISH_CONTENT" && trigger === "PUBLISH_COMPLETED") {
    return "Publishing again after a publish completes can loop. Schedule posts from Content → Push to calendar instead.";
  }
  return null;
}


export function defaultsForAction(action: string): Record<string, string> {
  if (action === "SET_LEAD_STATUS") return { status: "ENGAGING" };
  if (action === "CREATE_TASK") return { priority: "MEDIUM" };
  if (action === "CREATE_ALERT" || action === "SEND_NOTIFICATION") return { severity: "info" };
  return {};
}


export function configToForm(config: Rule["config"]): Record<string, string> {
  const out: Record<string, string> = {};
  if (config && typeof config === "object") {
    for (const [key, value] of Object.entries(config)) {
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        out[key] = String(value);
      }
    }
  }
  return out;
}


export function humanize(value: string): string {
  return value.replaceAll("_", " ").toLowerCase();
}


export function runBadgeClass(status: string): string {
  if (status === "OK") return "bg-emerald-500/10 text-emerald-600";
  if (status === "SKIPPED") return "bg-amber-500/10 text-amber-600";
  if (status === "FAILED") return "bg-rose-500/10 text-rose-500";
  return "bg-accent text-muted-foreground";
}


export function describeTrigger(trigger: WorkflowRow["trigger"]): string {
  switch (trigger.kind) {
    case "manual":
      return "Only when run manually";
    case "once":
      return "Once";
    case "hourly":
      return "Every hour";
    case "daily":
      return "Every day";
    case "weekly":
      return "Every week";
    case "monthly":
      return "Every month";
    case "custom-dates":
      return "Specific dates";
    case "event":
      return trigger.event ? `When ${humanize(trigger.event)}` : "When an event happens";
    default:
      return trigger.kind;
  }
}


export const WORKFLOW_STATUS: Record<string, { label: string; dot: string; text: string }> = {
  ACTIVE: { label: "Active", dot: "bg-emerald-500", text: "text-emerald-500" },
  PAUSED: { label: "Paused", dot: "bg-amber-500", text: "text-amber-500" },
  DRAFT: { label: "Draft", dot: "bg-muted-foreground/50", text: "text-muted-foreground" },
};


export function workflowStatus(status: string) {
  return WORKFLOW_STATUS[status] ?? { label: status, dot: "bg-muted-foreground/50", text: "text-muted-foreground" };
}


export function StepPipeline({ steps }: { steps: WorkflowRow["steps"] }) {
  if (steps.length === 0) return null;
  return (
    <ol className="mt-3 flex flex-wrap items-center gap-1.5">
      {steps.map((s, i) => (
        <li key={`${s.id}-${i}`} className="flex items-center gap-1.5">
          <span className="flex items-center gap-1.5 rounded-md border border-border bg-background/60 py-1 pl-1 pr-2">
            <span className="grid h-4 w-4 place-items-center rounded-full bg-accent text-[10px] font-semibold tabular-nums text-muted-foreground">
              {i + 1}
            </span>
            <span className="text-[11px] font-medium">{getCapability(s.capabilityId)?.name ?? s.capabilityId}</span>
            {s.approvalRequired && (
              <span className="rounded bg-amber-500/10 px-1 text-[9px] font-semibold uppercase tracking-wide text-amber-600">
                approval
              </span>
            )}
          </span>
          {i < steps.length - 1 && <ArrowRight className="h-3 w-3 text-muted-foreground/40" aria-hidden />}
        </li>
      ))}
    </ol>
  );
}
