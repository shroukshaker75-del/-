"use client";


import { useCallback, useEffect, useState } from "react";

import { ChevronLeft, ChevronRight, LayoutGrid, Loader2, List, Sparkles, Unplug } from "lucide-react";

import Link from "next/link";

import { currentMonth, formatMonthLabel } from "@ai-marketing-os/domain/client";

import { PageHeader } from "@/components/PageHeader";

import { ErrorNotice } from "@/components/ErrorNotice";

import { Button, buttonVariants } from "@/components/ui/button";

import { Card, CardContent } from "@/components/ui/card";

import { Input } from "@/components/ui/input";

import "@/components/ui/label";

import "@/components/ui/textarea";

import { toErrorDescription, type ErrorDescription } from "@/shared/errors/guidance";

import { getOrgId } from "@/features/workspace/hooks/selection";

import { cn } from "@/shared/utils";
import { CalendarEntryRow, CalendarRow, StrategyPillar, Readiness, statusTone, CalendarGrid } from "./page-support";


export default function ContentCalendarPage() {
  const [month, setMonth] = useState(currentMonth());
  const [loading, setLoading] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"month" | "list">("month");
  const [calendars, setCalendars] = useState<CalendarRow[]>([]);
  const [activeAccounts, setActiveAccounts] = useState<number | null>(null);
  const [strategyPillars, setStrategyPillars] = useState<StrategyPillar[] | null>(null);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [showAllMonths, setShowAllMonths] = useState(false);
  const [error, setError] = useState<ErrorDescription | null>(null);

  const loadCalendars = useCallback(async () => {
    try {
      const headers = { "x-organization-id": getOrgId() };
      const [calendarsRes, strategyRes, readinessRes, accountsRes] = await Promise.all([
        fetch("/api/content-calendar", { headers }),
        fetch("/api/strategy", { headers }),
        fetch("/api/content-calendar/readiness", { headers }),
        fetch("/api/social-accounts", { headers }),
      ]);
      if (accountsRes.ok) {
        const body = (await accountsRes.json()) as {
          platforms?: { accounts: { status?: string; hasToken?: boolean }[] }[];
        };
        const connected = (body.platforms ?? [])
          .flatMap((group) => group.accounts ?? [])
          .filter((account) => account.status === "ACTIVE" && account.hasToken).length;
        setActiveAccounts(connected);
      }
      if (readinessRes.ok) {
        setReadiness((await readinessRes.json()) as Readiness);
      }
      if (calendarsRes.ok) {
        const body = (await calendarsRes.json()) as { calendars?: CalendarRow[] };
        setCalendars(body.calendars ?? []);
      }
      if (strategyRes.ok) {
        const body = (await strategyRes.json()) as {
          strategies?: Array<{ status: string; contentPillars?: unknown }>;
        };
        const approved = (body.strategies ?? []).find((s) => s.status === "APPROVED");
        const pillarsParsed = Array.isArray(approved?.contentPillars)
          ? (approved.contentPillars as unknown[])
              .map((p) => {
                if (p === null || typeof p !== "object") return null;
                const pillar = (p as Record<string, unknown>).pillar;
                const share = (p as Record<string, unknown>).share;
                if (typeof pillar !== "string" || typeof share !== "string") return null;
                return { pillar, share };
              })
              .filter((p): p is StrategyPillar => p !== null)
          : null;
        setStrategyPillars(pillarsParsed);
      }
    } catch {
      // Listing is best-effort.
    }
  }, []);

  useEffect(() => { void loadCalendars(); }, [loadCalendars]);

  const generate = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/content-calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({ month }),
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Calendar generation failed." }));
        return;
      }
      void loadCalendars();
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not reach the calendar agent." }));
    } finally {
      setLoading(false);
    }
  };

  const approve = async (id: string) => {
    setApprovingId(id);
    setError(null);
    try {
      const res = await fetch(`/api/content-calendar/${id}/approve`, {
        method: "POST",
        headers: { "x-organization-id": getOrgId() },
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Approval failed." }));
        return;
      }
      void loadCalendars();
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Approval failed — try again." }));
    } finally {
      setApprovingId(null);
    }
  };

  const saveEntries = async (id: string, entries: CalendarEntryRow[]) => {
    setSavingId(id);
    setError(null);
    try {
      const res = await fetch(`/api/content-calendar/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({ entries }),
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Save failed." }));
        return;
      }
      void loadCalendars();
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Save failed — try again." }));
    } finally {
      setSavingId(null);
    }
  };

  const deleteCalendar = async (id: string) => {
    if (!window.confirm("Delete this draft calendar? This cannot be undone.")) return;
    setDeletingId(id);
    setError(null);
    try {
      const res = await fetch(`/api/content-calendar/${id}`, {
        method: "DELETE",
        headers: { "x-organization-id": getOrgId() },
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Delete failed." }));
        return;
      }
      void loadCalendars();
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Delete failed — try again." }));
    } finally {
      setDeletingId(null);
    }
  };

  const shiftMonth = (delta: number) => {
    const [y, m] = month.split("-").map(Number);
    const next = new Date(Date.UTC(y, m - 1 + delta, 1));
    setMonth(`${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`);
  };

  // The month picker drives the view: only the selected month's calendars show
  // by default (this is what made month navigation feel dead before — it only
  // fed the generate call while the list below ignored it). Each Generate
  // creates a NEW draft row, so repeated generates for one month stack up as
  // visible duplicates until the extras are deleted.
  const allDrafts = calendars.filter((c) => c.status === "DRAFT");
  const allHistory = calendars.filter((c) => c.status !== "DRAFT");
  const drafts = showAllMonths ? allDrafts : allDrafts.filter((c) => c.month === month);
  const history = showAllMonths ? allHistory : allHistory.filter((c) => c.month === month);
  const hiddenCount = showAllMonths ? 0 : calendars.length - drafts.length - history.length;
  const totalEntries = calendars.reduce((acc, c) => acc + (Array.isArray(c.entries) ? c.entries.length : 0), 0);
  const approvedCalendars = allHistory.filter((c) => c.status === "APPROVED").length;
  const blocked = readiness !== null && (!readiness.brain.ok || !readiness.strategy.ok || !readiness.llmConfigured);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Content calendar"
        description="Plan what to post each day, for which channel, and why. Approve a plan, then turn it into scheduled posts."
        actions={
          <>
            <Button variant={viewMode === "month" ? "secondary" : "outline"} size="sm" onClick={() => setViewMode("month")}>
              <LayoutGrid className="h-4 w-4" /> Month
            </Button>
            <Button variant={viewMode === "list" ? "secondary" : "outline"} size="sm" onClick={() => setViewMode("list")}>
              <List className="h-4 w-4" /> List
            </Button>
            <Button size="sm" onClick={() => void generate()} disabled={loading || !month}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              Generate calendar
            </Button>
          </>
        }
      />

      {activeAccounts === 0 && (
        <Card className="border-amber-500/30 bg-amber-500/5">
          <CardContent className="flex flex-wrap items-center gap-3 p-4">
            <Unplug className="h-5 w-5 shrink-0 text-amber-500" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-amber-600">No account connected yet</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                You can still plan here, but nothing can be scheduled or published until an account is connected.
              </p>
            </div>
            <span className={buttonVariants({ size: "sm" })} aria-disabled="true" data-pending-feature="/social-accounts">
              Connect an account
            </span>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="flex flex-col gap-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 rounded-xl bg-secondary p-1">
                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => shiftMonth(-1)} aria-label="Previous month">
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="w-40 border-0 bg-transparent text-center text-sm ring-0 focus-visible:ring-0" aria-label="Month to plan" />
                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => shiftMonth(1)} aria-label="Next month">
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
              <Button variant="secondary" size="sm" onClick={() => setMonth(currentMonth())}>Today</Button>
            </div>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="rounded-lg bg-secondary px-2.5 py-1 font-semibold text-foreground">{totalEntries} entries across {calendars.length} months</span>
              <span className="rounded-lg bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-400">{approvedCalendars} approved</span>
            </div>
          </div>
          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={() => setShowAllMonths(true)}
              className="self-start text-xs font-medium text-primary hover:underline"
            >
              Showing {formatMonthLabel(month)} only — {hiddenCount} other calendar{hiddenCount === 1 ? "" : "s"} hidden. Show all months
            </button>
          )}
          {showAllMonths && (
            <button
              type="button"
              onClick={() => setShowAllMonths(false)}
              className="self-start text-xs font-medium text-primary hover:underline"
            >
              Showing all months — back to {formatMonthLabel(month)} only
            </button>
          )}
        </CardContent>
      </Card>

      {readiness && (
        <Card className={blocked ? "border-amber-500/40" : "border-border"}>
          <CardContent className="flex flex-col gap-3 p-4">
            <p className="text-sm font-semibold">
              {blocked ? "Before you generate — missing real data" : "What the next calendar will be built from"}
            </p>
            {!readiness.brain.ok ? (
              <p className="text-xs text-amber-300">
                No business profile for this workspace yet — the calendar would be invented, not planned.
                <Link href="/onboarding" className="ml-2 font-medium text-primary hover:underline">Complete onboarding</Link>
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                {readiness.brain.businessName} · {readiness.brain.industry}
                {readiness.brain.place ? ` · ${readiness.brain.place}` : ""} ·{" "}
                {readiness.brain.products ?? 0} products, {readiness.brain.services ?? 0} services,{" "}
                {readiness.brain.audiences ?? 0} audiences
                {!readiness.brain.onboardingCompleted && (
                  <Link href="/onboarding" className="ml-2 font-medium text-primary hover:underline">Finish onboarding</Link>
                )}
              </p>
            )}
            <ul className="flex flex-col gap-1.5 text-xs">
              <li className={readiness.strategy.ok ? "text-emerald-400" : "text-rose-400"}>
                {readiness.strategy.ok
                  ? `Approved strategy${readiness.strategy.objective ? ` — “${readiness.strategy.objective}”` : ""} (pillars + channels locked in)`
                  : "No APPROVED strategy — generation is blocked until one exists."}{" "}
                {!readiness.strategy.ok && (
                  <Link href="/strategy" className="font-medium text-primary hover:underline">Go to Strategy</Link>
                )}
              </li>
              <li className={readiness.llmConfigured ? "text-emerald-400" : "text-rose-400"}>
                {readiness.llmConfigured ? "AI provider configured" : "AI provider NOT configured — add API key to .env and restart."}
              </li>
              <li className={readiness.personas.ok ? "text-muted-foreground" : "text-amber-300"}>
                {readiness.personas.ok
                  ? `${readiness.personas.count} completed persona(s) sharpen platform targeting`
                  : "No completed personas — platforms fall back to strategy channels only."}{" "}
                {!readiness.personas.ok && (
                  <span className="font-medium text-primary hover:underline" aria-disabled="true" data-pending-feature="/personas">Generate personas</span>
                )}
              </li>
              <li className={readiness.brandBook.ok ? "text-muted-foreground" : "text-amber-300"}>
                {readiness.brandBook.ok
                  ? "Approved brand book sets entry voice/tone"
                  : "No approved brand book — entries default to strategy positioning language."}{" "}
                {!readiness.brandBook.ok && (
                  <Link href="/branding" className="font-medium text-primary hover:underline">Approve a brand book</Link>
                )}
              </li>
              <li className={readiness.history.ok ? "text-muted-foreground" : "text-amber-300"}>
                {readiness.history.ok
                  ? `${readiness.history.count} history record(s) ground hooks in your past performance`
                  : "No marketing history — hooks rely on strategy + personas, not your own results."}{" "}
                {!readiness.history.ok && (
                  <Link href="/business-brain/marketing-history" className="font-medium text-primary hover:underline">Record marketing history</Link>
                )}
              </li>
            </ul>
          </CardContent>
        </Card>
      )}

      {drafts.length === 0 && !showAllMonths && allDrafts.length > 0 && (
        <Card>
          <CardContent className="p-4 text-xs text-muted-foreground">
            No calendar for {formatMonthLabel(month)} yet — {allDrafts.length} draft{allDrafts.length === 1 ? "" : "s"} exist for other months.{" "}
            <button type="button" onClick={() => setShowAllMonths(true)} className="font-medium text-primary hover:underline">
              Show all months
            </button>{" "}
            or press Generate calendar to plan {formatMonthLabel(month)}.
          </CardContent>
        </Card>
      )}

      {drafts.length > 0 && (
        <div className="flex flex-col gap-3">
          {drafts.map((draft) => (
            <CalendarGrid
              key={draft.id}
              calendar={draft}
              onApprove={(id) => void approve(id)}
              approvingId={approvingId}
              strategyPillars={strategyPillars}
              viewMode={viewMode}
              savingId={savingId}
              deletingId={deletingId}
              onSaveEntries={(id, entries) => void saveEntries(id, entries)}
              onDeleteCalendar={(id) => void deleteCalendar(id)}
            />
          ))}
        </div>
      )}

      {error && !loading && <ErrorNotice error={error} />}

      {history.length > 0 && (
        <Card>
          <CardContent className="flex flex-col gap-2 p-4">
            <p className="text-base font-semibold">Calendar History</p>
            {history.map((calendar) => (
              <div key={calendar.id} className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-sm text-foreground">{formatMonthLabel(calendar.month)} · {calendar.entries?.length ?? 0} entries</span>
                  <span className="text-xs text-muted-foreground">
                    {calendar.approvedAt ? `Approved ${new Date(calendar.approvedAt).toLocaleString()}` : new Date(calendar.createdAt).toLocaleString()}
                  </span>
                </div>
                <span className={cn("shrink-0 text-xs font-semibold uppercase tracking-wide", statusTone(calendar.status))}>{calendar.status}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
