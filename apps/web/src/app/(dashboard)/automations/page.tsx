"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Clock3,
  GitBranch,
  History,
  Loader2,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat2,
  Trash2,
  Zap,
} from "lucide-react";
import { GOAL_PRESETS, getCapability } from "@ai-marketing-os/domain/capabilities";
import { EmptyState } from "@/components/EmptyState";
import { getOrgId } from "@/lib/org-client";
import { cn } from "@/lib/utils";
import { PRESET_FALLBACK_ICON, PRESET_ICONS } from "./preset-icons";
import { RecurringAutopilot } from "./RecurringAutopilot";
import { WorkflowBuilder, type ExistingWorkflow } from "./WorkflowBuilder";

interface WorkflowRow {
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

interface WorkflowRunRow {
  id: string;
  status: string;
  error?: string | null;
  createdAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  workflow: { id: string; name: string };
  steps: { id: string; stepId: string; capabilityId: string; status: string; error?: string | null }[];
}

interface RuleRun {
  id: string;
  status: string;
  detail?: string | null;
  createdAt: string;
}

interface Rule {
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

interface RuleTestResult {
  status: string;
  detail: string;
}

interface Readiness {
  activeSocialAccounts: number;
  publishTargets: number;
  leads: number;
  inboxMessages: number;
}

const WORKER_ONLY_ACTIONS = new Set([
  "CALL_WEBHOOK",
  "RUN_AI_AGENT",
  "GENERATE_CONTENT",
  "PUBLISH_CONTENT",
  "UPDATE_CRM",
  "LOG_METRIC",
]);

/** Promised by the catalog, but not implemented for simple rules. */
const UNAVAILABLE_ACTIONS = new Set(["RUN_AI_AGENT", "GENERATE_CONTENT"]);

const WORKER_TRIGGERS = new Set([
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

const LEAD_STATUSES = ["NEW", "ENGAGING", "QUALIFIED", "LOST"] as const;
const SEVERITIES = ["info", "warning", "critical"] as const;

function needsWorker(trigger: string, action: string): boolean {
  if (UNAVAILABLE_ACTIONS.has(action)) return false;
  return WORKER_TRIGGERS.has(trigger) || WORKER_ONLY_ACTIONS.has(action);
}

const LEAD_TRIGGERS = new Set(["LEAD_CREATED"]);
const INBOX_TRIGGERS = new Set(["INBOX_LEAD", "INBOX_SPAM"]);

/** Warn before saving a rule that can never do anything for this trigger. */
function compatibilityWarning(trigger: string, action: string): string | null {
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

function defaultsForAction(action: string): Record<string, string> {
  if (action === "SET_LEAD_STATUS") return { status: "ENGAGING" };
  if (action === "CREATE_TASK") return { priority: "MEDIUM" };
  if (action === "CREATE_ALERT" || action === "SEND_NOTIFICATION") return { severity: "info" };
  return {};
}

function configToForm(config: Rule["config"]): Record<string, string> {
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

function humanize(value: string): string {
  return value.replaceAll("_", " ").toLowerCase();
}

function runBadgeClass(status: string): string {
  if (status === "OK") return "bg-emerald-500/10 text-emerald-600";
  if (status === "SKIPPED") return "bg-amber-500/10 text-amber-600";
  if (status === "FAILED") return "bg-rose-500/10 text-rose-500";
  return "bg-accent text-muted-foreground";
}

function describeTrigger(trigger: WorkflowRow["trigger"]): string {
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

const WORKFLOW_STATUS: Record<string, { label: string; dot: string; text: string }> = {
  ACTIVE: { label: "Active", dot: "bg-emerald-500", text: "text-emerald-500" },
  PAUSED: { label: "Paused", dot: "bg-amber-500", text: "text-amber-500" },
  DRAFT: { label: "Draft", dot: "bg-muted-foreground/50", text: "text-muted-foreground" },
};

function workflowStatus(status: string) {
  return WORKFLOW_STATUS[status] ?? { label: status, dot: "bg-muted-foreground/50", text: "text-muted-foreground" };
}

function StepPipeline({ steps }: { steps: WorkflowRow["steps"] }) {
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

export default function AutomationsPage() {
  const [rules, setRules] = useState<Rule[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowRow[]>([]);
  const [runs, setRuns] = useState<WorkflowRunRow[]>([]);
  const [scheduleCount, setScheduleCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [presetId, setPresetId] = useState<string | null>(null);
  const [tab, setTab] = useState<"workflows" | "rules" | "runs" | "autopilot">("workflows");
  const [editing, setEditing] = useState<ExistingWorkflow | null>(null);
  const [name, setName] = useState("");
  const [trigger, setTrigger] = useState("LEAD_CREATED");
  const [action, setAction] = useState("CREATE_ALERT");
  const [config, setConfig] = useState<Record<string, string>>({});
  const [editingRule, setEditingRule] = useState<Rule | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [workerOnline, setWorkerOnline] = useState<boolean | null>(null);
  const [ruleTests, setRuleTests] = useState<Record<string, RuleTestResult>>({});
  const [expandedRuns, setExpandedRuns] = useState<Record<string, boolean>>({});
  const [triggers, setTriggers] = useState<string[]>(["LEAD_CREATED"]);
  const [actions, setActions] = useState<string[]>(["CREATE_ALERT"]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const publishingBlocked = readiness?.activeSocialAccounts === 0;

  // Sensible defaults per action so the config block is never a blank box.
  // Editing preserves the saved config instead of resetting it.
  useEffect(() => {
    if (editingRule) return;
    setConfig(defaultsForAction(action));
  }, [action, editingRule]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const headers = { "x-organization-id": getOrgId() };
      const [ar, sc, wf, rn] = await Promise.all([
        fetch("/api/automations", { headers }).then((r) => r.json()),
        fetch("/api/automation-schedules", { headers }).then((r) => r.json()).catch(() => null),
        fetch("/api/workflows", { headers }).then((r) => r.json()).catch(() => null),
        fetch("/api/workflows/runs", { headers }).then((r) => r.json()).catch(() => null),
      ]);
      setRules(ar.rules ?? []);
      if (Array.isArray(ar.triggers) && ar.triggers.length > 0) setTriggers(ar.triggers);
      if (Array.isArray(ar.actions) && ar.actions.length > 0) setActions(ar.actions);
      setWorkerOnline(typeof ar.workerOnline === "boolean" ? ar.workerOnline : null);
      setReadiness(ar.readiness ?? null);
      setScheduleCount(sc?.schedules?.length ?? 0);
      setWorkflows(wf?.workflows ?? []);
      setRuns(rn?.runs ?? []);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const setWorkflowStatus = async (w: WorkflowRow, status: string) => {
    setBusyId(w.id);
    try {
      const res = await fetch(`/api/workflows/${w.id}`, {
        method: "PATCH", headers: { "x-organization-id": getOrgId(), "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Update failed");
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusyId(null);
    }
  };

  const deleteWorkflow = async (w: WorkflowRow) => {
    setBusyId(w.id);
    try {
      await fetch(`/api/workflows/${w.id}`, { method: "DELETE", headers: { "x-organization-id": getOrgId() } });
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const manualRun = async (w: WorkflowRow) => {
    setBusyId(w.id);
    try {
      const res = await fetch(`/api/workflows/${w.id}/runs`, {
        method: "POST", headers: { "x-organization-id": getOrgId(), "Content-Type": "application/json" },
        body: "{}",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Run failed");
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Run failed");
    } finally {
      setBusyId(null);
    }
  };

  const setRunStatus = async (runId: string, status: string) => {
    setBusyId(runId);
    try {
      await fetch(`/api/workflows/runs/${runId}`, {
        method: "PATCH", headers: { "x-organization-id": getOrgId(), "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      await load();
    } finally {
      setBusyId(null);
    }
  };
  const toggleRule = async (r: Rule) => {
    await fetch(`/api/automations/${r.id}`, {
      method: "PATCH", headers: { "x-organization-id": getOrgId(), "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !r.enabled }),
    });
    void load();
  };

  const testRule = async (r: Rule) => {
    setBusyId(r.id);
    setRuleTests((prev) => {
      const next = { ...prev };
      delete next[r.id];
      return next;
    });
    try {
      const res = await fetch(`/api/automations/${r.id}/run`, {
        method: "POST",
        headers: { "x-organization-id": getOrgId(), "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun: true }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Test failed");
      const result = body.results?.[0];
      setRuleTests((prev) => ({
        ...prev,
        [r.id]: result ?? { status: "SKIPPED", detail: body.error ?? "The rule was not evaluated." },
      }));
    } catch (e) {
      setRuleTests((prev) => ({
        ...prev,
        [r.id]: { status: "FAILED", detail: e instanceof Error ? e.message : "Test failed" },
      }));
    } finally {
      setBusyId(null);
    }
  };

  const saveRule = async () => {
    if (!name.trim()) return;
    setFormError(null);

    // Build the config the action actually reads. Empty strings are dropped so
    // a blank optional field does not shadow a default.
    const cleaned: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(config)) {
      const trimmed = value.trim();
      if (!trimmed) continue;
      cleaned[key] = key === "value" ? Number(trimmed) : trimmed;
    }

    if (action === "CREATE_TASK" && !String(cleaned.title ?? "").trim()) {
      setFormError("Task rules need a title — add one under Task title.");
      return;
    }
    if (action === "CALL_WEBHOOK") {
      const url = String(cleaned.url ?? "");
      if (!/^https?:\/\//i.test(url)) {
        setFormError("Webhook rules need an http(s) URL.");
        return;
      }
    }
    if (action === "LOG_METRIC") {
      if (!String(cleaned.name ?? "").trim() || !Number.isFinite(cleaned.value)) {
        setFormError("Metric rules need a name and a numeric value.");
        return;
      }
    }
    if (action === "PUBLISH_CONTENT" && publishingBlocked) {
      setFormError("Connect Facebook, TikTok or another account first — publishing rules can't post without one.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(
        editingRule ? `/api/automations/${editingRule.id}` : "/api/automations",
        {
          method: editingRule ? "PATCH" : "POST",
          headers: { "x-organization-id": getOrgId(), "Content-Type": "application/json" },
          body: JSON.stringify({ name, trigger, action, config: cleaned }),
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Save failed");
      setName(""); setEditingRule(null); setFormOpen(false); void load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Save failed");
    } finally { setSaving(false); }
  };

  const startEdit = (r: Rule) => {
    setEditingRule(r);
    setName(r.name);
    setTrigger(r.trigger);
    setAction(r.action);
    setConfig({ ...defaultsForAction(r.action), ...configToForm(r.config) });
    setFormError(null);
    setConfirmDelete(null);
    setFormOpen(true);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const cancelEdit = () => {
    setEditingRule(null);
    setName("");
    setFormError(null);
    setFormOpen(false);
    setConfig(defaultsForAction(action));
  };

  const openBuilder = (preset: string | null = null) => {
    setEditing(null);
    setPresetId(preset);
    setBuilderOpen(true);
    setTab("workflows");
  };

  const closeBuilder = () => {
    setBuilderOpen(false);
    setEditing(null);
    setPresetId(null);
  };

  const openRuleForm = () => {
    setTab("rules");
    setEditingRule(null);
    setName("");
    setFormError(null);
    setConfig(defaultsForAction(action));
    setFormOpen(true);
  };

  const deleteRule = async (r: Rule) => {
    setBusyId(r.id);
    try {
      const res = await fetch(`/api/automations/${r.id}`, {
        method: "DELETE", headers: { "x-organization-id": getOrgId() },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Delete failed");
      if (editingRule?.id === r.id) cancelEdit();
      setConfirmDelete(null);
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusyId(null);
    }
  };

  const setCfg = (key: string, value: string) => {
    setConfig((prev) => ({ ...prev, [key]: value }));
  };

  const enabledCount = rules.filter((r) => r.enabled).length;
  const totalRuns = rules.reduce((a, r) => a + (r.runCount ?? 0), 0);
  const activeWorkflows = workflows.filter((w) => w.status === "ACTIVE").length;
  const pausedWorkflows = workflows.filter((w) => w.status !== "ACTIVE").length;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1
            className="text-2xl font-semibold tracking-tight sm:text-[28px]"
            data-tour="automations-automations-recipes-trigger-rules"
          >
            Automations
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Workflows that run on their own — ready-made templates or a sequence you compose step by step.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={openRuleForm}
            className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium transition-colors hover:bg-accent"
          >
            <Zap className="h-3.5 w-3.5" /> New rule
          </button>
          <button
            onClick={() => openBuilder(null)}
            className="flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground transition-colors hover:brightness-110"
          >
            <Plus className="h-4 w-4" /> New workflow
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              workerOnline === true ? "bg-emerald-500" : workerOnline === false ? "bg-amber-500" : "bg-muted-foreground/40",
            )}
          />
          {workerOnline === true ? "Worker online" : workerOnline === false ? "Worker offline" : "Worker status unknown"}
        </span>
        <span className="hidden h-3 w-px bg-border sm:block" />
        <span>
          <b className="font-semibold tabular-nums text-foreground">{activeWorkflows}</b> workflows active
          {pausedWorkflows > 0 ? ` · ${pausedWorkflows} paused` : ""}
        </span>
        <span className="hidden h-3 w-px bg-border sm:block" />
        <span>
          <b className="font-semibold tabular-nums text-foreground">{enabledCount}</b> of {rules.length} rules live
        </span>
        <span className="hidden h-3 w-px bg-border sm:block" />
        <span>
          <b className="font-semibold tabular-nums text-foreground">{totalRuns}</b> rule runs logged
        </span>
        <span className="hidden h-3 w-px bg-border sm:block" />
        <span>
          <b className="font-semibold tabular-nums text-foreground">{scheduleCount}</b> autopilot schedule{scheduleCount === 1 ? "" : "s"}
        </span>
      </div>

      {readiness && readiness.activeSocialAccounts === 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
          <p className="min-w-0 flex-1 text-muted-foreground">
            <span className="font-semibold text-amber-700 dark:text-amber-400">Connect an account to post.</span>{" "}
            Lead, inbox and alert rules still work. Rules that publish to social media stay blocked until you connect an account.
          </p>
          <Link href="/social-accounts" className="font-medium text-primary underline underline-offset-2">
            Connect an account
          </Link>
        </div>
      )}

      {workerOnline === false && (
        <div className="flex gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <p className="font-semibold text-amber-700 dark:text-amber-400">Background worker offline</p>
            <p className="mt-0.5 text-muted-foreground">
              Event rules (lead created, inbox, experiments) still run inline. Scheduled triggers, webhooks,
              publishing and workflow runs stay queued until the worker runs:{" "}
              <code className="rounded bg-background px-1 py-0.5">pnpm --filter @ai-marketing-os/worker dev</code>
            </p>
          </div>
        </div>
      )}

      <div
        role="tablist"
        aria-label="Automation views"
        className="flex items-center gap-1 overflow-x-auto border-b border-border"
      >
        {([
          { id: "workflows", label: "Workflows", icon: GitBranch, count: workflows.length },
          { id: "rules", label: "Rules", icon: Zap, count: rules.length },
          { id: "runs", label: "Run history", icon: History, count: runs.length },
          { id: "autopilot", label: "Autopilot", icon: Repeat2, count: scheduleCount },
        ] as const).map(({ id, label, icon: Icon, count }) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              "-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              tab === id
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
            <span
              className={cn(
                "rounded-full px-1.5 text-[11px] tabular-nums",
                tab === id ? "bg-primary/15 text-primary" : "bg-accent text-muted-foreground",
              )}
            >
              {count}
            </span>
          </button>
        ))}
      </div>

      {tab === "rules" && formOpen && (
        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold">
              {editingRule ? `Edit rule: ${editingRule.name}` : "New automation rule"}
            </p>
            <button onClick={cancelEdit} className="text-xs font-medium text-muted-foreground hover:text-foreground">
              Cancel
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Rule name — e.g. Hot lead alarm…"
              className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none"
            />
            <select
              value={trigger}
              onChange={(e) => setTrigger(e.target.value)}
              aria-label="Trigger"
              className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none"
            >
              {triggers.map((value) => (
                <option key={value} value={value}>
                  When: {humanize(value)}
                </option>
              ))}
            </select>
            <select
              value={action}
              onChange={(e) => {
                const next = e.target.value;
                setAction(next);
                setConfig(defaultsForAction(next));
              }}
              aria-label="Action"
              className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none"
            >
              {actions
                .filter((value) => !UNAVAILABLE_ACTIONS.has(value) || value === action)
                .map((value) => (
                  <option key={value} value={value}>
                    Then: {humanize(value)}
                  </option>
                ))}
            </select>
          </div>

          {/* Action settings — without these several actions silently no-op. */}
          <div className="rounded-xl border border-border/70 bg-background/60 p-2.5">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Action settings</p>

            {action === "CREATE_ALERT" && (
              <div className="grid gap-2 sm:grid-cols-3">
                <input
                  aria-label="Alert title"
                  value={config.title ?? ""}
                  onChange={(e) => setCfg("title", e.target.value)}
                  placeholder="Alert title (optional)"
                  className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none"
                />
                <select
                  aria-label="Alert severity"
                  value={config.severity ?? "info"}
                  onChange={(e) => setCfg("severity", e.target.value)}
                  className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none"
                >
                  {SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <input
                  aria-label="Alert link"
                  value={config.href ?? ""}
                  onChange={(e) => setCfg("href", e.target.value)}
                  placeholder="Link (optional) — /leads"
                  className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none"
                />
                <input
                  aria-label="Alert detail"
                  value={config.detail ?? ""}
                  onChange={(e) => setCfg("detail", e.target.value)}
                  placeholder="Alert detail (optional) — what should the alert say?"
                  className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none sm:col-span-3"
                />
              </div>
            )}

            {action === "SET_LEAD_STATUS" && (
              <div className="grid gap-2 sm:grid-cols-2">
                <select
                  aria-label="Lead status"
                  value={config.status ?? "ENGAGING"}
                  onChange={(e) => setCfg("status", e.target.value)}
                  className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none"
                >
                  {LEAD_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <p className="text-[11px] text-muted-foreground">
                  Moves the lead carried by the trigger. Use LEAD_CREATED (new lead or landing-page capture).
                </p>
              </div>
            )}

            {action === "CREATE_TASK" && (
              <div className="grid gap-2 sm:grid-cols-3">
                <input
                  aria-label="Task title"
                  value={config.title ?? ""}
                  onChange={(e) => setCfg("title", e.target.value)}
                  placeholder="Task title (required)"
                  className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none sm:col-span-2"
                />
                <select
                  aria-label="Task priority"
                  value={config.priority ?? "MEDIUM"}
                  onChange={(e) => setCfg("priority", e.target.value)}
                  className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none"
                >
                  {["LOW", "MEDIUM", "HIGH", "URGENT"].map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
                <input
                  aria-label="Task description"
                  value={config.description ?? ""}
                  onChange={(e) => setCfg("description", e.target.value)}
                  placeholder="Description (optional)"
                  className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none sm:col-span-3"
                />
              </div>
            )}

            {action === "SEND_NOTIFICATION" && (
              <div className="grid gap-2 sm:grid-cols-3">
                <input
                  aria-label="Notification message"
                  value={config.message ?? ""}
                  onChange={(e) => setCfg("message", e.target.value)}
                  placeholder="Notification message (optional)"
                  className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none sm:col-span-2"
                />
                <select
                  aria-label="Notification severity"
                  value={config.severity ?? "info"}
                  onChange={(e) => setCfg("severity", e.target.value)}
                  className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none"
                >
                  {SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
            )}

            {(action === "ARCHIVE_INBOX" || action === "MARK_INBOX_READ") && (
              <p className="text-[11px] text-muted-foreground">
                Applies to the inbox message carried by the trigger. Use INBOX_LEAD or INBOX_SPAM.
              </p>
            )}

            {action === "CALL_WEBHOOK" && (
              <>
                <div className="grid gap-2 sm:grid-cols-4">
                  <input
                    aria-label="Webhook URL"
                    value={config.url ?? ""}
                    onChange={(e) => setCfg("url", e.target.value)}
                    placeholder="https://example.com/webhook"
                    className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none sm:col-span-3"
                  />
                  <select
                    aria-label="Webhook method"
                    value={config.method ?? "POST"}
                    onChange={(e) => setCfg("method", e.target.value)}
                    className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none"
                  >
                    {["POST", "PUT", "PATCH"].map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                </div>
                <p className="mt-2 text-[11px] text-amber-600">
                  Runs in the background worker. Private/localhost addresses are refused; use a public http(s) endpoint.
                </p>
              </>
            )}

            {action === "LOG_METRIC" && (
              <>
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    aria-label="Metric name"
                    value={config.name ?? ""}
                    onChange={(e) => setCfg("name", e.target.value)}
                    placeholder="Metric name (required)"
                    className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none"
                  />
                  <input
                    aria-label="Metric value"
                    value={config.value ?? ""}
                    onChange={(e) => setCfg("value", e.target.value)}
                    inputMode="decimal"
                    placeholder="Value (required, number)"
                    className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none"
                  />
                </div>
                <p className="mt-2 text-[11px] text-amber-600">Runs in the background worker.</p>
              </>
            )}

            {action === "PUBLISH_CONTENT" && (
              <>
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    aria-label="Content asset ID"
                    value={config.assetId ?? ""}
                    onChange={(e) => setCfg("assetId", e.target.value)}
                    placeholder="Content asset ID (required)"
                    className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none"
                  />
                  <input
                    aria-label="Publish target ID"
                    value={config.targetId ?? ""}
                    onChange={(e) => setCfg("targetId", e.target.value)}
                    placeholder="Publish target ID (optional on publish triggers)"
                    className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none"
                  />
                </div>
                <p className="mt-2 text-[11px] text-amber-600">
                  Runs in the background worker. Most users should schedule posts from Content → Push to calendar
                  instead; this action only exists for ID-driven pipelines.
                </p>
              </>
            )}

            {UNAVAILABLE_ACTIONS.has(action) && (
              <p className="text-[11px] text-rose-500">
                Not implemented for rules. Save is disabled — build this step in a Workflow instead.
              </p>
            )}

            {WORKER_ONLY_ACTIONS.has(action) && !UNAVAILABLE_ACTIONS.has(action) && !["CALL_WEBHOOK", "LOG_METRIC", "PUBLISH_CONTENT"].includes(action) && (
              <p className="text-[11px] text-amber-600">
                This action runs in the background worker. The rule is saved now and runs as soon as the worker is
                online — “Test” will explain that instead of pretending it succeeded.
              </p>
            )}
          </div>

          {compatibilityWarning(trigger, action) && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-2 py-1.5 text-[11px] text-amber-700 dark:text-amber-400">
              {compatibilityWarning(trigger, action)}
            </p>
          )}

          {action === "PUBLISH_CONTENT" && publishingBlocked && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-2 py-1.5 text-[11px] text-amber-700 dark:text-amber-400">
              Connect Facebook, TikTok or another account first — this rule can&apos;t post without one.{" "}
              <Link href="/social-accounts" className="font-medium underline underline-offset-2">
                Connect an account
              </Link>
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[11px] text-muted-foreground">
              {humanize(trigger)} → {humanize(action)}
            </p>
            {needsWorker(trigger, action) && (
              <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-600">
                needs worker
              </span>
            )}
            <button
              onClick={() => void saveRule()}
              disabled={saving || !name.trim() || UNAVAILABLE_ACTIONS.has(action) || (action === "PUBLISH_CONTENT" && publishingBlocked)}
              className="ml-auto rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-40"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : editingRule ? "Save changes" : "Save rule"}
            </button>
          </div>
          {formError && <p className="text-xs text-rose-500">{formError}</p>}
        </div>
      )}

      {tab === "workflows" && (
        <div role="tabpanel" aria-label="Workflows" className="flex flex-col gap-5">
          {!builderOpen && (
            <section className="flex flex-col gap-3">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold">Start from a template</h2>
                  <p className="text-sm text-muted-foreground">
                    One click fills the steps and the schedule. Adjust anything before you launch.
                  </p>
                </div>
                <button onClick={() => openBuilder(null)} className="text-xs font-medium text-primary hover:underline">
                  Start blank instead
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {GOAL_PRESETS.map((g) => {
                  const Icon = PRESET_ICONS[g.id] ?? PRESET_FALLBACK_ICON;
                  return (
                    <button
                      key={g.id}
                      onClick={() => openBuilder(g.id)}
                      className="group flex h-full flex-col items-start gap-2 rounded-xl border border-border bg-card p-3.5 text-left transition-colors hover:border-primary/50 hover:bg-accent/30"
                    >
                      <span className="flex w-full items-center justify-between">
                        <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary">
                          <Icon className="h-4 w-4" />
                        </span>
                        <span className="text-[11px] tabular-nums text-muted-foreground">
                          {g.capabilityIds.length} {g.capabilityIds.length === 1 ? "step" : "steps"}
                        </span>
                      </span>
                      <span className="text-sm font-medium">{g.title}</span>
                      <span className="text-xs leading-relaxed text-muted-foreground">{g.description}</span>
                      <span className="mt-auto inline-flex items-center gap-1 pt-1.5 text-[11px] font-medium text-primary">
                        Use template <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {builderOpen && (
            <WorkflowBuilder
              key={presetId ?? editing?.id ?? "blank"}
              existing={editing}
              initialPresetId={presetId}
              onDone={() => {
                closeBuilder();
                void load();
              }}
            />
          )}

          {!builderOpen && (
          <section className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">
                Your workflows{" "}
                <span className="font-normal tabular-nums text-muted-foreground">({workflows.length})</span>
              </h2>
              {workflows.length > 0 && (
                <button onClick={() => openBuilder(null)} className="flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                  <Plus className="h-3 w-3" /> New workflow
                </button>
              )}
            </div>

            {loading ? (
              <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading workflows…
              </p>
            ) : workflows.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border px-4 py-10 text-center">
                <GitBranch className="mx-auto h-5 w-5 text-muted-foreground" />
                <p className="mt-2 text-sm font-medium">No workflows yet</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Pick a template above, or build one step by step.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card/40">
                {workflows.map((w) => {
                  const meta = workflowStatus(w.status);
                  const lastRun = w.runs?.[0];
                  return (
                    <li key={w.id} className="p-3.5 transition-colors hover:bg-accent/20">
                      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", meta.dot)} aria-hidden />
                            <h3 className="truncate text-sm font-semibold">{w.name}</h3>
                            <span className="shrink-0 text-[11px] text-muted-foreground">v{w.version}</span>
                            <span className={cn("shrink-0 text-[11px] font-medium", meta.text)}>{meta.label}</span>
                          </div>
                          <p className="mt-0.5 truncate text-xs text-muted-foreground">{w.goal || "No goal set"}</p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                          {w.status === "ACTIVE" ? (
                            <button
                              onClick={() => void manualRun(w)}
                              disabled={busyId === w.id}
                              className="flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground transition-colors hover:brightness-110 disabled:opacity-50"
                            >
                              {busyId === w.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                              Run now
                            </button>
                          ) : (
                            <button
                              onClick={() => void setWorkflowStatus(w, "ACTIVE")}
                              disabled={busyId === w.id}
                              className="flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground transition-colors hover:brightness-110 disabled:opacity-50"
                            >
                              <Play className="h-3 w-3" /> Activate
                            </button>
                          )}
                          {w.status === "ACTIVE" && (
                            <button
                              onClick={() => void setWorkflowStatus(w, "PAUSED")}
                              disabled={busyId === w.id}
                              aria-label={`Pause ${w.name}`}
                              className="rounded-md border border-border bg-card p-1.5 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                            >
                              <Pause className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            onClick={() => {
                              setEditing({
                                id: w.id,
                                name: w.name,
                                goal: w.goal,
                                trigger: w.trigger,
                                steps: w.steps,
                                launchApprovalRequired: w.launchApprovalRequired,
                                maxCreditsPerRun: w.maxCreditsPerRun,
                              });
                              setPresetId(null);
                              setBuilderOpen(true);
                            }}
                            aria-label={`Edit ${w.name}`}
                            className="rounded-md border border-border bg-card p-1.5 text-muted-foreground transition-colors hover:text-foreground"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          {confirmDelete === w.id ? (
                            <span className="flex items-center gap-1">
                              <button
                                onClick={() => void deleteWorkflow(w)}
                                disabled={busyId === w.id}
                                className="rounded-md bg-rose-600 px-2 py-1 text-xs font-medium text-white disabled:opacity-50"
                              >
                                Delete
                              </button>
                              <button
                                onClick={() => setConfirmDelete(null)}
                                className="rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                              >
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              onClick={() => setConfirmDelete(w.id)}
                              aria-label={`Delete ${w.name}`}
                              className="rounded-md border border-border bg-card p-1.5 text-muted-foreground transition-colors hover:text-rose-500"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <StepPipeline steps={w.steps} />

                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <Clock3 className="h-3 w-3" />
                          {describeTrigger(w.trigger)}
                        </span>
                        {w.nextRunAt && w.status === "ACTIVE" && (
                          <span>Next {new Date(w.nextRunAt).toLocaleString()}</span>
                        )}
                        <span className="tabular-nums">{w._count?.runs ?? 0} runs</span>
                        {lastRun && (
                          <span className={lastRun.status === "FAILED" ? "text-rose-500" : "text-emerald-600"}>
                            Last {lastRun.status.toLowerCase()}
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          )}
        </div>
      )}

      {tab === "runs" && (
        <div role="tabpanel" aria-label="Run history" className="flex flex-col gap-3">
          <div>
            <h2 className="text-base font-semibold">Run history</h2>
            <p className="text-sm text-muted-foreground">
              Every workflow execution, newest first. A failed step stops the steps after it.
            </p>
          </div>
          {runs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border px-4 py-10 text-center">
              <History className="mx-auto h-5 w-5 text-muted-foreground" />
              <p className="mt-2 text-sm font-medium">No runs recorded yet</p>
              <p className="mt-1 text-xs text-muted-foreground">Activate a workflow or press Run now to create the first run.</p>
            </div>
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card/40">
              {runs.slice(0, 8).map((run) => (
                <li key={run.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 p-3 text-xs">
                  <span className="font-semibold">{run.workflow.name}</span>
                  <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-medium",
                    run.status === "COMPLETED" ? "bg-emerald-500/10 text-emerald-600"
                    : run.status === "FAILED" ? "bg-rose-500/10 text-rose-500"
                    : run.status === "WAITING_APPROVAL" ? "bg-amber-500/10 text-amber-600"
                    : "bg-accent text-muted-foreground")}>
                    {run.status}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {run.steps.filter((s) => s.status === "OK").length}/{run.steps.length} steps · {new Date(run.createdAt).toLocaleString()}
                  </span>
                  {run.error && <span className="w-full truncate text-rose-500">{run.error}</span>}
                  <span className="ml-auto flex gap-1.5">
                    {(run.status === "RUNNING" || run.status === "QUEUED" || run.status === "WAITING_APPROVAL") && (
                      <button onClick={() => void setRunStatus(run.id, "CANCELLED")} disabled={busyId === run.id} className="rounded-md bg-accent px-2 py-1 font-medium disabled:opacity-50">Cancel</button>
                    )}
                    {run.status === "PAUSED" && (
                      <button onClick={() => void setRunStatus(run.id, "QUEUED")} disabled={busyId === run.id} className="rounded-md bg-accent px-2 py-1 font-medium disabled:opacity-50">Resume</button>
                    )}
                    {(run.status === "RUNNING" || run.status === "QUEUED") && (
                      <button onClick={() => void setRunStatus(run.id, "PAUSED")} disabled={busyId === run.id} className="rounded-md bg-accent px-2 py-1 font-medium disabled:opacity-50">Pause</button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === "rules" && (
        <div role="tabpanel" aria-label="Rules" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold">Trigger rules</h2>
              <p className="text-sm text-muted-foreground">
                One event, one action. Use a workflow above when you need several steps.
              </p>
            </div>
            {!formOpen && (
              <button
                onClick={openRuleForm}
                className="flex items-center gap-1 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-accent"
              >
                <Plus className="h-3 w-3" /> New rule
              </button>
            )}
          </div>
        {loading ? (
          <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading rules…</p>
        ) : rules.length === 0 ? (
          <EmptyState
            title="No automation rules yet"
            description="Create a trigger → action rule, or start a multi-step workflow from a template."
          />
        ) : (
          <div className="flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-card/40">
            {rules.map((r) => {
              const lastRun = r.runs?.[0];
              const test = ruleTests[r.id];
              const expanded = expandedRuns[r.id];
              const workerNeeded = needsWorker(r.trigger, r.action);
              const warning = compatibilityWarning(r.trigger, r.action);
              return (
                <div key={r.id} className="p-3 text-xs">
                  <div className="flex flex-wrap items-start gap-2">
                    <Zap className="mt-0.5 h-4 w-4 shrink-0 text-lime-500" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{r.name}</p>
                      <p className="text-muted-foreground">
                        {humanize(r.trigger)} → {humanize(r.action)} · {r.runCount} runs
                        {r.lastRunAt ? ` · last ${new Date(r.lastRunAt).toLocaleString()}` : " · never run"}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {!r.enabled && (
                          <span className="rounded bg-accent px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                            paused
                          </span>
                        )}
                        {workerNeeded && (
                          <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-600">
                            needs worker
                          </span>
                        )}
                        {warning && (
                          <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-600">
                            no effect
                          </span>
                        )}
                        {lastRun && (
                          <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide", runBadgeClass(lastRun.status))}>
                            last: {lastRun.status}
                          </span>
                        )}
                        {lastRun?.detail && (
                          <span className="min-w-0 max-w-full truncate text-muted-foreground" title={lastRun.detail}>
                            {lastRun.detail}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      onClick={() => void testRule(r)}
                      disabled={busyId === r.id || (r.action === "PUBLISH_CONTENT" && publishingBlocked)}
                      title={
                        r.action === "PUBLISH_CONTENT" && publishingBlocked
                          ? "Connect an account first — publishing rules need one."
                          : "Test run — nothing is created or changed"
                      }
                      className="flex items-center gap-1 rounded-md bg-accent px-2 py-1 font-medium disabled:opacity-50"
                    >
                      {busyId === r.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                      Test
                    </button>
                    <button
                      onClick={() => startEdit(r)}
                      className="rounded-md bg-accent px-2 py-1 font-medium"
                    >
                      Edit
                    </button>
                    <button
                      onClick={() => void toggleRule(r)}
                      aria-label={r.enabled ? "Pause rule" : "Resume rule"}
                      disabled={!r.enabled && r.action === "PUBLISH_CONTENT" && publishingBlocked}
                      title={
                        !r.enabled && r.action === "PUBLISH_CONTENT" && publishingBlocked
                          ? "Connect an account first — publishing rules need one."
                          : undefined
                      }
                      className={cn("relative h-6 w-11 shrink-0 rounded-full disabled:opacity-40", r.enabled ? "bg-emerald-500" : "bg-muted")}
                    >
                      <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white", r.enabled ? "left-[22px]" : "left-0.5")} />
                    </button>
                    {confirmDelete === r.id ? (
                      <span className="flex items-center gap-1">
                        <button onClick={() => void deleteRule(r)} disabled={busyId === r.id} className="rounded-md bg-rose-600 px-2 py-1 font-medium text-white disabled:opacity-50">
                          Confirm delete
                        </button>
                        <button onClick={() => setConfirmDelete(null)} className="rounded-md px-2 py-1 font-medium text-muted-foreground">
                          Cancel
                        </button>
                      </span>
                    ) : (
                      <button onClick={() => setConfirmDelete(r.id)} className="rounded-md px-2 py-1 font-medium text-muted-foreground hover:text-rose-500">
                        Delete
                      </button>
                    )}
                  </div>

                  {warning && (
                    <p className="mt-1.5 rounded-lg border border-amber-500/25 bg-amber-500/5 px-2 py-1 text-[11px] text-amber-700 dark:text-amber-400">
                      {warning}
                    </p>
                  )}

                  {test && (
                    <p className={cn("mt-1.5 rounded-lg px-2 py-1 text-[11px]", runBadgeClass(test.status))}>
                      Test ({test.status}): {test.detail}
                    </p>
                  )}

                  {(r.runs?.length ?? 0) > 0 && (
                    <div className="mt-1.5">
                      <button
                        onClick={() => setExpandedRuns((prev) => ({ ...prev, [r.id]: !prev[r.id] }))}
                        className="text-[11px] font-medium text-primary"
                      >
                        {expanded ? "Hide" : "Show"} run history ({r.runs?.length})
                      </button>
                      {expanded && (
                        <div className="mt-1 flex flex-col gap-1">
                          {r.runs?.map((run) => (
                            <div key={run.id} className="flex flex-wrap items-center gap-1.5">
                              <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase", runBadgeClass(run.status))}>
                                {run.status}
                              </span>
                              <span className="text-muted-foreground">
                                {new Date(run.createdAt).toLocaleString()}
                                {run.detail ? ` · ${run.detail}` : ""}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        </div>
      )}

      {tab === "autopilot" && (
        <div role="tabpanel" aria-label="Autopilot">
          <RecurringAutopilot />
        </div>
      )}
    </div>
  );
}
