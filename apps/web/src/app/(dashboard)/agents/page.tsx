"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Bot,
  Cpu,
  LayoutGrid,
  List,
  Loader2,
  Pause,
  Play,
  Plus,
  ShieldCheck,
  Trash2,
  Wallet,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/EmptyState";
import { getOrgId } from "@/lib/org-client";
import { useAccountGate, AccountGateWall } from "@/lib/use-account-gate";

// Legacy rule action → capability registry id (single shared vocabulary).
// Statuses come from the registry; this map only translates names.
const ACTION_CAPABILITY: Record<string, { id: string; status: "live" | "partial" | "unavailable" }> = {
  CREATE_ALERT: { id: "alerts.notify", status: "live" },
  SEND_NOTIFICATION: { id: "alerts.notify", status: "live" },
  SET_LEAD_STATUS: { id: "leads.manage", status: "live" },
  ARCHIVE_INBOX: { id: "inbox.triage", status: "live" },
  MARK_INBOX_READ: { id: "inbox.triage", status: "live" },
  CREATE_TASK: { id: "tasks.create", status: "live" },
  CALL_WEBHOOK: { id: "webhook.call", status: "live" },
  UPDATE_CRM: { id: "crm.update", status: "live" },
  LOG_METRIC: { id: "metrics.log", status: "live" },
  PUBLISH_CONTENT: { id: "video.dispatch", status: "live" },
  GENERATE_CONTENT: { id: "content.generate", status: "unavailable" },
  RUN_AI_AGENT: { id: "ai.agent-run", status: "unavailable" },
};
import { useWorkspacePrefs } from "@/lib/use-workspace-prefs";
import { formatWorkspaceDateTime } from "@/lib/workspace-format";

// ─── Agents → registry over real automation workers ──────────────────────────
// Every card is an AutomationRule (trigger → action worker with run history).
// Enable/disable PATCHes the rule; Run-now dry-runs it; Pause-all flips the
// autopilot master switch. Guardrails are MarketingRules; the feed is recent
// AutomationRuns. Full editing lives on /automations.

interface Run {
  id: string;
  status: string;
  detail?: string | null;
  createdAt: string;
}

interface Rule {
  id: string;
  name: string;
  description?: string | null;
  trigger: string;
  action: string;
  enabled: boolean;
  runCount: number;
  lastRunAt?: string | null;
  createdAt: string;
  runs: Run[];
  _count: { runs: number };
}

interface Autopilot {
  level: "ASSISTANT" | "COPILOT" | "AUTOPILOT";
  enabled: boolean;
  limits?: Record<string, unknown>;
}

interface Guardrail {
  id: string;
  type: string;
  category: string;
  value: string;
  enabled: boolean;
}

function authHeaders(json?: boolean): Record<string, string> {
  const h: Record<string, string> = { "x-organization-id": getOrgId() };
  if (json) h["Content-Type"] = "application/json";
  return h;
}

const TRIGGER_LABEL: Record<string, string> = {
  LEAD_CREATED: "New lead arrives",
  INBOX_LEAD: "Inbox looks like a buyer",
  INBOX_SPAM: "Inbox spam detected",
  EXPERIMENT_COMPLETED: "Experiment concludes",
  DAILY_SCHEDULED: "Daily schedule",
  HOURLY_SCHEDULED: "Hourly schedule",
  WEEKLY_SCHEDULED: "Weekly schedule",
  MONTHLY_SCHEDULED: "Monthly schedule",
  VIDEO_COMPLETED: "Video render finished",
  VIDEO_FAILED: "Video render failed",
  PUBLISH_COMPLETED: "Post published",
  PUBLISH_FAILED: "Post failed to publish",
  RESEARCH_COMPLETED: "Research finished",
  SCAN_COMPLETED: "Website scan finished",
  REPURPOSE_COMPLETED: "Repurpose finished",
  SOURCE_VIDEO_COMPLETED: "Source video processed",
  TRENDS_SCAN_COMPLETED: "Trend scan finished",
  COMPETITOR_INTEL_COMPLETED: "Competitor scan finished",
  ADS_RECOMMENDATION_READY: "Ads recommendation ready",
  ANALYST_REPORT_READY: "Analyst report ready",
  MANUAL_RUN: "Manual run only",
};

const ACTION_LABEL: Record<string, string> = {
  CREATE_ALERT: "Raise an alert",
  SET_LEAD_STATUS: "Set lead status",
  ARCHIVE_INBOX: "Archive inbox thread",
  MARK_INBOX_READ: "Mark inbox read",
  CREATE_TASK: "Create task",
  SEND_NOTIFICATION: "Send notification",
  CALL_WEBHOOK: "Call webhook",
  RUN_AI_AGENT: "Run AI agent",
  GENERATE_CONTENT: "Generate content",
  PUBLISH_CONTENT: "Publish content",
  UPDATE_CRM: "Update CRM",
  LOG_METRIC: "Log metric",
};

// Actions that never execute from the web Dry-run path —
// apps/web/src/lib/automations.ts returns "Skipped: X runs only in worker".
const WORKER_ONLY_ACTIONS = new Set([
  "CALL_WEBHOOK",
  "RUN_AI_AGENT",
  "GENERATE_CONTENT",
  "PUBLISH_CONTENT",
  "UPDATE_CRM",
  "LOG_METRIC",
]);

// Human-readable prereqs shown in the Deploy form + per-card warnings.
const ACTION_NEEDS: Record<string, string> = {
  CREATE_ALERT: "Works immediately — creates an Alert.",
  SET_LEAD_STATUS: "Needs leads in the CRM (Leads module).",
  ARCHIVE_INBOX: "Needs inbox messages (Inbox module).",
  MARK_INBOX_READ: "Needs inbox messages (Inbox module).",
  CREATE_TASK: "Works immediately — creates a Tasks row. Needs a task title (set in Full editor).",
  SEND_NOTIFICATION: "Works immediately — creates an Alert notification.",
  CALL_WEBHOOK: "Worker-only. Needs a webhook URL in config (Full editor) + worker running.",
  RUN_AI_AGENT: "Worker-only. Needs agent + prompt in config (Full editor) + worker running.",
  GENERATE_CONTENT: "Worker-only. Needs type + brief in config (Full editor) + worker running.",
  PUBLISH_CONTENT: "Runs in the background. Needs a connected social account, an asset and a publish slot. A test run only reports what would happen.",
  UPDATE_CRM: "Worker-only. Needs lead/deal/customer id in context or config.",
  LOG_METRIC: "Worker-only. Needs metric name + value in config.",
};

const TRIGGER_NEEDS: Record<string, string> = {
  LEAD_CREATED: "Fires when a new lead is saved.",
  INBOX_LEAD: "Fires when an inbox message is classified as a buyer.",
  INBOX_SPAM: "Fires when spam is detected.",
  EXPERIMENT_COMPLETED: "Fires when an A/B experiment finishes.",
  DAILY_SCHEDULED: "Fires daily from worker cron (needs worker + Redis).",
  HOURLY_SCHEDULED: "Fires hourly from worker cron (needs worker + Redis).",
  WEEKLY_SCHEDULED: "Fires weekly from worker cron (needs worker + Redis).",
  MONTHLY_SCHEDULED: "Fires monthly from worker cron (needs worker + Redis).",
  VIDEO_COMPLETED: "Fires after a video render finishes in the worker.",
  VIDEO_FAILED: "Fires after a video render fails in the worker.",
  PUBLISH_COMPLETED: "Fires AFTER a post is published — it cannot publish by itself. Needs publish history.",
  PUBLISH_FAILED: "Fires after a publish attempt fails.",
  RESEARCH_COMPLETED: "Fires after market research finishes.",
  SCAN_COMPLETED: "Fires after a website scan finishes.",
  REPURPOSE_COMPLETED: "Fires after a repurpose job finishes.",
  SOURCE_VIDEO_COMPLETED: "Fires after a source video is processed.",
  TRENDS_SCAN_COMPLETED: "Fires after a trend scan finishes.",
  COMPETITOR_INTEL_COMPLETED: "Fires after a competitor scan finishes.",
  ADS_RECOMMENDATION_READY: "Fires when an ads recommendation is generated.",
  ANALYST_REPORT_READY: "Fires when an analyst report is ready.",
  MANUAL_RUN: "Only runs when you press Test run (or call the API). It never fires on its own.",
};

export default function AgentsPage() {
  // F-005 Phase C: run timestamps render in the workspace Timezone Base.
  const { timezone: workspaceTimezone } = useWorkspacePrefs();
  const [rules, setRules] = useState<Rule[]>([]);
  const [triggers, setTriggers] = useState<string[]>([]);
  const [actions, setActions] = useState<string[]>([]);
  const [autopilot, setAutopilot] = useState<Autopilot | null>(null);
  const [guardrails, setGuardrails] = useState<Guardrail[]>([]);
  const [totalTokens, setTotalTokens] = useState(0);
  const [readiness, setReadiness] = useState<{
    activeSocialAccounts: number;
    publishTargets: number;
    leads: number;
    inboxMessages: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmRetire, setConfirmRetire] = useState<string | null>(null);
  const [filter, setFilter] = useState("All");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ name: "", description: "", trigger: "", action: "" });
  const gate = useAccountGate();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [au, ap, ru, us] = await Promise.all([
        fetch("/api/automations", { headers: authHeaders() }).then((r) => r.json()),
        fetch("/api/autopilot", { headers: authHeaders() }).then((r) => r.json()).catch(() => null),
        fetch("/api/rules", { headers: authHeaders() }).then((r) => r.json()).catch(() => null),
        fetch("/api/ai-usage", { headers: authHeaders() }).then((r) => r.json()).catch(() => null),
      ]);
      if (au.error) throw new Error(au.error);
      setRules(au.rules ?? []);
      setTriggers(au.triggers ?? []);
      setActions(au.actions ?? []);
      if (au.readiness) setReadiness(au.readiness);
      if (ap?.config) setAutopilot({ level: ap.config.level, enabled: ap.config.enabled, limits: ap.config.limits ?? {} });
      setGuardrails(ru?.rules ?? []);
      setTotalTokens(us?.totals?._sum?.totalTokens ?? 0);
      setForm((f) => ({
        ...f,
        trigger: f.trigger || au.triggers?.[0] || "",
        action: f.action || au.actions?.[0] || "",
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load agents");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleRule = async (id: string, enabled: boolean) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/automations/${id}`, {
        method: "PATCH",
        headers: authHeaders(true),
        body: JSON.stringify({ enabled }),
      });
      if (!res.ok) throw new Error("Toggle failed");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Toggle failed");
    } finally {
      setBusyId(null);
    }
  };

  const runNow = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch(`/api/automations/${id}/run`, { method: "POST", headers: authHeaders(true) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Run failed");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Run failed");
    } finally {
      setBusyId(null);
    }
  };

  const removeRule = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch(`/api/automations/${id}`, { method: "DELETE", headers: authHeaders() });
      if (!res.ok) throw new Error("Delete failed");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusyId(null);
      setConfirmRetire(null);
    }
  };

  const createRule = async () => {
    if (!form.name.trim() || !form.trigger || !form.action) return;
    setBusyId("create");
    setError(null);
    try {
      const res = await fetch("/api/automations", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({ name: form.name.trim(), description: form.description.trim(), trigger: form.trigger, action: form.action }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Deploy failed");
      setForm({ name: "", description: "", trigger: triggers[0] ?? "", action: actions[0] ?? "" });
      setShowCreate(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Deploy failed");
    } finally {
      setBusyId(null);
    }
  };

  const pauseAll = async (enabled: boolean) => {
    setBusyId("mesh");
    setError(null);
    try {
      const res = await fetch("/api/autopilot", {
        method: "PATCH",
        headers: authHeaders(true),
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Mesh switch failed");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Mesh switch failed");
    } finally {
      setBusyId(null);
    }
  };

  const setLevel = async (level: Autopilot["level"]) => {
    setBusyId("mesh");
    try {
      await fetch("/api/autopilot", { method: "PATCH", headers: authHeaders(true), body: JSON.stringify({ level }) });
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const meshPaused = autopilot ? !autopilot.enabled : false;
  const enabledCount = rules.filter((r) => r.enabled).length;
  const totalRuns = rules.reduce((a, r) => a + (r._count?.runs ?? 0), 0);
  const activeGuardrails = guardrails.filter((g) => g.enabled).length;

  const filters = useMemo(() => {
    const ts = Array.from(new Set(rules.map((r) => r.trigger)));
    return ["All", ...ts];
  }, [rules]);

  const visible = rules.filter((r) => filter === "All" || r.trigger === filter);

  // Must stay above the `gate.blocked` early return below: a hook after a
  // conditional return makes React throw "Rendered fewer hooks than expected"
  // the moment the gate flips from open to blocked.
  const feed = useMemo(
    () =>
      rules
        .flatMap((r) => r.runs.map((run) => ({ ...run, ruleName: r.name })))
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, 6),
    [rules],
  );

  if (!loading && gate.blocked) {
    return (
      <div className="flex flex-col gap-4">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Dashboard <span className="mx-1">›</span> AI Agents & Orchestration <span className="mx-1">›</span>{" "}
            <span className="text-indigo-500">AI Agents</span>
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-[28px]">AI agents that handle your busywork</h1>
        </div>
        <AccountGateWall feature="AI agent automation" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Dashboard <span className="mx-1">›</span> AI Agents & Orchestration <span className="mx-1">›</span>{" "}
            <span className="text-indigo-500">AI Agents</span>
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-[28px]" data-tour="agents-autonomous-agent-mesh-swarm-registry">AI agents that handle your busywork</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Each agent watches for something (a new lead, a finished video) and does a job. Turn them on or off,
            run a test, and see what happened every time.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn("rounded-full px-2.5 py-1 text-xs font-medium", meshPaused ? "bg-amber-500/10 text-amber-600" : "bg-emerald-500/10 text-emerald-600")}>
            ● {meshPaused ? "Mesh Paused" : `Mesh Live · ${autopilot?.level ?? "…"}`}
          </span>
          <button
            onClick={() => void pauseAll(meshPaused)}
            disabled={busyId === "mesh"}
            className={cn(
              "flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium",
              meshPaused ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600" : "border-rose-500/30 bg-rose-500/10 text-rose-500",
            )}
          >
            {meshPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            {busyId === "mesh" ? "Switching…" : meshPaused ? "Resume Mesh" : "Pause Mesh"}
          </button>
          <button
            onClick={() => setShowCreate((v) => !v)}
            disabled={gate.blocked || gate.loading}
            title={gate.blocked ? "Connect Facebook, TikTok or another account first" : undefined}
            className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" /> Deploy New Agent
          </button>
        </div>
      </div>
      {error && <p className="text-sm text-rose-500">{error}</p>}

      {readiness && readiness.activeSocialAccounts === 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm">
          <ShieldCheck className="h-5 w-5 shrink-0 text-amber-500" />
          <div className="min-w-0 flex-1">
            <p className="font-bold text-amber-600">Connect Facebook, TikTok or another account first</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {readiness.publishTargets === 0
                ? "Agents that post need a connected account. Alerts, tasks and inbox agents still work without one."
                : "Accounts are disconnected. Reconnect on Social Accounts or publishing agents will keep failing."}
              {" "}Leads: {readiness.leads} · Inbox: {readiness.inboxMessages} · Publish slots: {readiness.publishTargets}
            </p>
          </div>
          <Link href="/social-accounts" className={cn(buttonVariants({ variant: "default", size: "sm" }), "bg-amber-600 hover:bg-amber-700 text-white")}>
            Connect account
          </Link>
        </div>
      )}

      {showCreate && (
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-sm font-bold">Deploy New Agent</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Creates a trigger → action worker. It fires automatically from now on and logs every run.</p>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <label className="grid gap-1 text-xs font-medium">Agent name
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Hot-lead alert" className="h-9 rounded-md border border-input bg-transparent px-3 font-normal" />
            </label>
            <label className="grid gap-1 text-xs font-medium">Description (optional)
              <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What this worker watches for" className="h-9 rounded-md border border-input bg-transparent px-3 font-normal" />
            </label>
            <label className="grid gap-1 text-xs font-medium">Trigger
              <select value={form.trigger} onChange={(e) => setForm({ ...form, trigger: e.target.value })} className="h-9 rounded-md border border-input bg-transparent px-2 font-normal">
                {triggers.map((t) => <option key={t} value={t}>{TRIGGER_LABEL[t] ?? t}</option>)}
              </select>
              {form.trigger && TRIGGER_NEEDS[form.trigger] && (
                <span className="font-normal text-muted-foreground">{TRIGGER_NEEDS[form.trigger]}</span>
              )}
            </label>
            <label className="grid gap-1 text-xs font-medium">Action
              <select value={form.action} onChange={(e) => setForm({ ...form, action: e.target.value })} className="h-9 rounded-md border border-input bg-transparent px-2 font-normal">
                {actions.map((a) => <option key={a} value={a}>{ACTION_LABEL[a] ?? a}</option>)}
              </select>
              {form.action && ACTION_NEEDS[form.action] && (
                <span className={cn("font-normal", WORKER_ONLY_ACTIONS.has(form.action) ? "text-amber-600" : "text-muted-foreground")}>
                  {ACTION_NEEDS[form.action]}
                </span>
              )}
              {form.action === "PUBLISH_CONTENT" && readiness && readiness.activeSocialAccounts === 0 && (
                <span className="font-normal text-amber-600">
                  Blocked: no ACTIVE social account. <Link href="/social-accounts" className="underline">Connect one first</Link> — otherwise this agent will only log “Skipped”.
                </span>
              )}
              {form.action && WORKER_ONLY_ACTIONS.has(form.action) && (
                <span className="font-normal text-muted-foreground">
                  Note: this quick form creates no config — finish setup in <Link href="/automations" className="underline">Full editor</Link>.
                </span>
              )}
            </label>
          </div>
          <div className="mt-3 flex gap-2">
            <button
              onClick={() => void createRule()}
              disabled={
                busyId === "create" ||
                !form.name.trim() ||
                (form.action === "PUBLISH_CONTENT" && readiness !== null && readiness.activeSocialAccounts === 0)
              }
              title={
                form.action === "PUBLISH_CONTENT" && readiness !== null && readiness.activeSocialAccounts === 0
                  ? "Connect a social account first"
                  : undefined
              }
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
            >
              {busyId === "create" ? "Deploying…" : "Deploy Agent"}
            </button>
            <button onClick={() => setShowCreate(false)} className="rounded-lg px-3 py-1.5 text-xs font-medium text-muted-foreground">Cancel</button>
          </div>
        </div>
      )}

      {/* KPI strip */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {[
          { k: "REGISTERED AGENTS", v: `${rules.length}`, u: "", s: `${enabledCount} enabled · ${rules.length - enabledCount} paused`, icon: Bot },
          { k: "WORKER EXECUTIONS", v: `${totalRuns}`, u: "runs", s: rules.length > 0 && rules.every((r) => (r._count?.runs ?? 0) === 0) ? "No firings recorded yet" : "Logged AutomationRuns", icon: Zap },
          { k: "AUTONOMY LEVEL", v: autopilot?.level ?? "—", u: autopilot?.enabled ? "live" : "paused", s: autopilot?.enabled ? "Mesh master switch on" : "Mesh master switch off", icon: Cpu },
          { k: "AI INFERENCE METERED", v: totalTokens >= 1_000_000 ? `${(totalTokens / 1_000_000).toFixed(1)}M` : `${totalTokens.toLocaleString()}`, u: "tokens", s: `${activeGuardrails} guardrails enforced`, icon: Wallet },
        ].map((c) => (
          <div key={c.k} className="rounded-2xl border border-border bg-card p-4">
            <div className="flex items-start justify-between">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{c.k}</p>
              <c.icon className="h-4 w-4 text-indigo-500" />
            </div>
            <p className="mt-1 text-2xl font-bold">
              {c.v} {c.u && <span className="text-sm font-medium text-muted-foreground">{c.u}</span>}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">{c.s}</p>
          </div>
        ))}
      </div>

      {/* filter bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card p-3">
        <span className="text-[11px] font-semibold uppercase text-muted-foreground">Filter mesh:</span>
        {filters.map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={cn(
              "rounded-lg px-3 py-1.5 text-xs font-medium",
              filter === f ? "bg-indigo-600 text-white" : "bg-accent text-foreground/70 hover:bg-accent/70",
            )}
          >
            {f === "All" ? `All (${rules.length})` : (TRIGGER_LABEL[f] ?? f)}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2 text-xs">
          <Link href="/automations" className={buttonVariants({ variant: "secondary", size: "sm" })}>Full editor</Link>
          <button onClick={() => setView("grid")} className={cn("rounded-md p-1.5", view === "grid" ? "bg-indigo-600 text-white" : "bg-accent")}><LayoutGrid className="h-3.5 w-3.5" /></button>
          <button onClick={() => setView("list")} className={cn("rounded-md p-1.5", view === "list" ? "bg-indigo-600 text-white" : "bg-accent")}><List className="h-3.5 w-3.5" /></button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_300px]">
        <div>
          {loading ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-border bg-card py-16 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading agent mesh…
            </div>
          ) : visible.length === 0 ? (
            <EmptyState
              title={rules.length === 0 ? "No agents deployed" : "No agents on this trigger"}
              description={
                rules.length === 0
                  ? "Deploy your first trigger → action worker above — it fires automatically and logs every run here."
                  : "Pick another trigger filter."
              }
            />
          ) : (
            <div className={cn("grid gap-3", view === "grid" ? "md:grid-cols-2" : "grid-cols-1")}>
              {visible.map((a) => (
                <div key={a.id} className={cn("rounded-2xl border border-border bg-card p-4", (!a.enabled || meshPaused) && "opacity-70")}>
                  <div className="flex items-start gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-500/10 text-violet-600">
                      <Bot className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold">{a.name}</p>
                      <p className="truncate text-[11px] text-muted-foreground">{TRIGGER_LABEL[a.trigger] ?? a.trigger} → {ACTION_LABEL[a.action] ?? a.action}</p>
                      {ACTION_CAPABILITY[a.action] && (
                        <p className="mt-0.5 text-[11px]">
                          <span className={cn("rounded px-1.5 py-0.5 font-medium", ACTION_CAPABILITY[a.action].status === "live" ? "bg-emerald-500/10 text-emerald-600" : "bg-amber-500/10 text-amber-600")}>
                            {ACTION_CAPABILITY[a.action].id} · {ACTION_CAPABILITY[a.action].status}
                          </span>
                        </p>
                      )}
                    </div>
                    <button
                      onClick={() => void toggleRule(a.id, !a.enabled)}
                      disabled={busyId === a.id}
                      className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", a.enabled && !meshPaused ? "bg-emerald-500/10 text-emerald-600" : "bg-amber-500/10 text-amber-600")}
                    >
                      {a.enabled ? (meshPaused ? "Mesh paused" : "Active") : "Paused"}
                    </button>
                  </div>
                  {a.description && <p className="mt-2 text-xs leading-relaxed text-foreground/80">{a.description}</p>}
                  {WORKER_ONLY_ACTIONS.has(a.action) && (
                    <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-600">
                      Worker-only action: a test run reports “Skipped” by design. Needs a worker + config in{" "}
                      <Link href="/automations" className="underline">Full editor</Link>.
                      {a.action === "PUBLISH_CONTENT" && readiness && readiness.activeSocialAccounts === 0 && (
                        <> No ACTIVE social account — <Link href="/social-accounts" className="underline">connect one</Link> or it can never fire.</>
                      )}
                    </p>
                  )}
                  {a.trigger === "PUBLISH_COMPLETED" && (
                    <p className="mt-2 rounded-lg border border-border bg-accent/40 p-2 text-[11px] text-muted-foreground">
                      Trigger fires only AFTER a post publishes — it cannot publish by itself. Pair publishing with MANUAL_RUN or a schedule instead.
                    </p>
                  )}
                  <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                    {[
                      { k: "Total runs", v: `${a._count?.runs ?? 0}` },
                      { k: "Cycle runs", v: `${a.runCount}` },
                      { k: "Last fired", v: a.lastRunAt ? formatWorkspaceDateTime(a.lastRunAt, workspaceTimezone, { dateOnly: true }) : "Never" },
                    ].map((s) => (
                      <div key={s.k} className="rounded-lg border border-border p-2">
                        <p className="text-[10px] uppercase text-muted-foreground">{s.k}</p>
                        <p className="text-sm font-bold">{s.v}</p>
                      </div>
                    ))}
                  </div>
                  {a.runs.length > 0 && (
                    <div
                      className={cn(
                        "mt-2 rounded-lg p-2 text-[11px]",
                        (a.runs[0].detail ?? "").startsWith("Skipped:")
                          ? "border border-amber-500/30 bg-amber-500/10 text-amber-600"
                          : "bg-accent/40 text-muted-foreground",
                      )}
                    >
                      {(a.runs[0].detail ?? "").startsWith("Skipped:") ? "Needs setup — " : "Latest: "}
                      {a.runs[0].detail || a.runs[0].status} · {formatWorkspaceDateTime(a.runs[0].createdAt, workspaceTimezone)}
                    </div>
                  )}
                  <div className="mt-2 flex items-center justify-between border-t border-border pt-2 text-[11px]">
                    <button
                      onClick={() => void runNow(a.id)}
                      disabled={busyId === a.id || gate.blocked}
                      title={gate.blocked ? "Connect Facebook, TikTok or another account first" : "Test run — nothing is posted"}
                      className="font-medium text-indigo-500 disabled:opacity-50"
                    >
                      {busyId === a.id ? "Running…" : "▷ Test run (nothing is posted)"}
                    </button>
                    {confirmRetire === a.id ? (
                      <span className="flex items-center gap-2">
                        <button
                          onClick={() => void removeRule(a.id)}
                          disabled={busyId === a.id}
                          className="font-medium text-rose-500 disabled:opacity-50"
                        >
                          {busyId === a.id ? "Retiring…" : "Confirm retire"}
                        </button>
                        <button
                          onClick={() => setConfirmRetire(null)}
                          disabled={busyId === a.id}
                          className="text-muted-foreground disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </span>
                    ) : (
                      <button
                        onClick={() => setConfirmRetire(a.id)}
                        disabled={busyId === a.id}
                        aria-label={`Retire ${a.name}`}
                        className="flex items-center gap-1 text-muted-foreground hover:text-rose-500 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Retire
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* right rail: mesh switch + guardrails + feed */}
        <div className="flex flex-col gap-3">
          <div className="rounded-2xl border border-border bg-card p-4 text-sm">
            <div className="flex items-center justify-between">
              <p className="font-bold">Autonomy Level</p>
              <span className={cn("rounded-md px-2 py-0.5 text-[11px]", meshPaused ? "bg-amber-500/10 text-amber-600" : "bg-emerald-500/10 text-emerald-600")}>
                {autopilot?.level ?? "—"}
              </span>
            </div>
            <div className="mt-2 flex gap-1.5">
              {(["ASSISTANT", "COPILOT", "AUTOPILOT"] as const).map((l) => (
                <button
                  key={l}
                  onClick={() => void setLevel(l)}
                  disabled={busyId === "mesh"}
                  className={cn("flex-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold", autopilot?.level === l ? "bg-indigo-600 text-white" : "bg-accent text-foreground/70")}
                >
                  {l}
                </button>
              ))}
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">Assistant recommends · Copilot prepares + executes on approval · Autopilot executes within limits.</p>
          </div>
          <div className="rounded-2xl border border-border bg-card p-4 text-sm">
            <div className="flex items-center justify-between">
              <p className="font-bold">Mesh Guardrails</p>
              <span className="flex items-center gap-1 rounded-md bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-600">
                <ShieldCheck className="h-3 w-3" /> {activeGuardrails}/{guardrails.length} on
              </span>
            </div>
            <div className="mt-2 flex flex-col gap-1.5 text-xs">
              {guardrails.length === 0 && <p className="text-muted-foreground">No marketing rules yet — every agent inherits them once set.</p>}
              {guardrails.slice(0, 5).map((g) => (
                <div key={g.id} className="rounded-lg border border-border p-2">
                  <p className="font-medium">{g.type === "FORBID" ? "⛔" : "✓"} {g.value.length > 80 ? `${g.value.slice(0, 80)}…` : g.value}</p>
                  <p className="text-[11px] text-muted-foreground">{g.category} · {g.enabled ? "enforced" : "off"}</p>
                </div>
              ))}
            </div>
          </div>
          <div className="rounded-2xl border border-border bg-card p-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-bold">Live Execution Feed</p>
              <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-600">{totalRuns} runs</span>
            </div>
            <div className="mt-2 flex flex-col gap-1 text-xs">
              {feed.length === 0 && <p className="text-muted-foreground">No executions logged yet — workers record a run every time they fire.</p>}
              {feed.map((f) => (
                <div key={f.id} className="rounded-lg border border-border p-2.5">
                  <p className="font-medium">{f.ruleName}</p>
                  <p className="text-muted-foreground">{f.detail || f.status} · {new Date(f.createdAt).toLocaleString()}</p>
                </div>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2 rounded-2xl border border-border bg-card p-3 text-xs">
            <Bot className="h-4 w-4 shrink-0 text-indigo-500" />
            <p><strong>Mesh broadcast:</strong> {meshPaused ? "Mesh paused by operator — workers held." : `${enabledCount} workers armed · ${totalRuns} runs logged · ${activeGuardrails} guardrails enforced.`}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
