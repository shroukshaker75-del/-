"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Loader2, Pause, Play } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { getOrgId } from "@/features/workspace/hooks/selection";
import { useAccountGate, AccountGateWall } from "@/features/publishing/hooks/use-account-gate";
import { cn } from "@/shared/utils";

interface ActivityEntry {
  id: string;
  action: string;
  entityType: string;
  createdAt: string;
  actor?: { name: string | null } | null;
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

// ─── Agent Activity → real execution history ─────────────────────────────────
// Audit trail rows plus workflow run/step records. No demo events: an empty
// workspace shows an empty state, not a fabricated telemetry stream.

export default function AgentActivityPage() {
  const [live, setLive] = useState(true);
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [runs, setRuns] = useState<WorkflowRunRow[]>([]);
  const [loading, setLoading] = useState(true);
  const gate = useAccountGate();
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    try {
      const headers = { "x-organization-id": getOrgId() };
      const [a, w] = await Promise.all([
        fetch("/api/activity?limit=50", { headers }).then((r) => r.json()).catch(() => null),
        fetch("/api/workflows/runs", { headers }).then((r) => r.json()).catch(() => null),
      ]);
      setEntries(a?.entries ?? []);
      setRuns(w?.runs ?? []);
    } catch {
      // Offline — keep last known rows.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    if (live) {
      timer.current = setInterval(() => void load(), 15000);
    }
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [load, live]);

  const okRuns = runs.filter((r) => r.status === "COMPLETED").length;
  const failedRuns = runs.filter((r) => r.status === "FAILED").length;

  if (!loading && gate.blocked) {
    return (
      <div className="flex flex-col gap-4">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Dashboard <span className="mx-1">›</span> AI Agents & Orchestration <span className="mx-1">›</span>{" "}
            <span className="text-indigo-500">Agent Activity</span>
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-[28px]">Agent Activity</h1>
        </div>
        <AccountGateWall feature="agent activity" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Dashboard <span className="mx-1">›</span> AI Agents & Orchestration <span className="mx-1">›</span>{" "}
            <span className="text-indigo-500">Agent Activity</span>
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-[28px]" data-tour="agents-activity-real-time-agent-activity-telemetry-stream">Agent Activity</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            Real execution history: workflow runs with per-step records plus the workspace audit trail.
          </p>
        </div>
        <button
          onClick={() => setLive((v) => !v)}
          className={cn("flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white", live ? "bg-emerald-700" : "bg-muted text-foreground")}
        >
          {live ? <><span className="h-1.5 w-1.5 rounded-full bg-white" /> Live: ON</> : <><Play className="h-3.5 w-3.5" /> Live: OFF</>}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
        {[
          { k: "WORKFLOW RUNS", v: `${runs.length}`, u: "", s: runs.length === 0 ? "No runs yet" : `${okRuns} completed · ${failedRuns} failed` },
          { k: "AUDIT ENTRIES", v: `${entries.length}`, u: "", s: entries.length === 0 ? "No entries yet" : "Latest workspace activity" },
          { k: "REFRESH", v: live ? "Live" : "Paused", u: "", s: "Polls every 15s while live" },
        ].map((c) => (
          <div key={c.k} className="rounded-2xl border border-border bg-card p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{c.k}</p>
            <p className="mt-1 text-2xl font-bold">{c.v} {c.u && <span className="text-sm font-medium text-muted-foreground">{c.u}</span>}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">● {c.s}</p>
          </div>
        ))}
      </div>

      <div className="rounded-2xl border border-border bg-card p-4">
        <p className="text-sm font-bold">Workflow executions</p>
        {loading ? (
          <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
        ) : runs.length === 0 ? (
          <div className="mt-2">
            <EmptyState
              title="No executions yet"
              description="Activate a workflow in Automations — every run lands here with per-step status, inputs, outputs and errors."
              action={<Link href="/automations" className="text-sm text-indigo-500 hover:underline">Open Automations →</Link>}
            />
          </div>
        ) : (
          <div className="mt-2 flex flex-col gap-1.5 text-xs">
            {runs.map((run) => (
              <div key={run.id} className="rounded-lg border border-border p-2.5">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{run.workflow.name}</span>
                  <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-medium",
                    run.status === "COMPLETED" ? "bg-emerald-500/10 text-emerald-600"
                    : run.status === "FAILED" ? "bg-rose-500/10 text-rose-500"
                    : "bg-accent text-muted-foreground")}>
                    {run.status}
                  </span>
                  <span className="text-muted-foreground">{new Date(run.createdAt).toLocaleString()}</span>
                </p>
                <div className="mt-1 flex flex-col gap-0.5">
                  {run.steps.map((s) => (
                    <p key={s.id} className="text-muted-foreground">
                      <span className="font-mono">{s.stepId}</span> · {s.capabilityId} ·{" "}
                      <span className={s.status === "OK" ? "text-emerald-600" : s.status === "FAILED" ? "text-rose-500" : ""}>{s.status}</span>
                      {s.error && <span className="text-rose-500"> — {s.error.slice(0, 120)}</span>}
                    </p>
                  ))}
                </div>
                {run.error && <p className="mt-1 text-rose-500">{run.error}</p>}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-border bg-card p-4">
        <p className="text-sm font-bold">Workspace audit trail ({entries.length})</p>
        {entries.length === 0 && !loading ? (
          <p className="mt-1 text-xs text-muted-foreground">No audit entries yet.</p>
        ) : (
          <div className="mt-2 flex max-h-80 flex-col gap-1 overflow-y-auto text-xs">
            {entries.map((e) => (
              <p key={e.id} className="truncate text-muted-foreground">
                <span className="font-mono text-indigo-500">#{e.id.slice(-6)}</span> · {e.action} · {e.entityType}
                {e.actor?.name ? ` · ${e.actor.name}` : ""} · {new Date(e.createdAt).toLocaleString()}
              </p>
            ))}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
        <Pause className="h-3 w-3" /> Polling pauses automatically when Live is off.
      </div>
    </div>
  );
}
