"use client";

import { useCallback, useEffect, useState } from "react";
import {
  BadgeCheck,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Loader2,
  List,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  TriangleAlert,
  Unplug,
  X,
} from "lucide-react";
import Link from "next/link";
import { currentMonth, formatMonthLabel } from "@ai-marketing-os/domain/client";
import { PageHeader } from "@/components/PageHeader";
import { ErrorNotice } from "@/components/ErrorNotice";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toErrorDescription, describeError, type ErrorDescription } from "@/lib/error-guidance";
import { getOrgId } from "@/lib/org-client";
import { cn } from "@/lib/utils";

interface CalendarEntryRow {
  date: string;
  platform: string;
  pillar: string;
  format: string;
  hook: string;
  why: string;
}

interface CalendarRow {
  id: string;
  month: string;
  status: "DRAFT" | "APPROVED" | "SUPERSEDED";
  entries: CalendarEntryRow[] | null;
  warnings: string[] | null;
  approvedAt: string | null;
  createdAt: string;
}

interface StrategyPillar {
  pillar: string;
  share: string;
}

interface Readiness {
  llmConfigured: boolean;
  brain: {
    ok: boolean;
    businessName?: string;
    industry?: string;
    place?: string;
    hasDescription?: boolean;
    onboardingCompleted?: boolean;
    products?: number;
    services?: number;
    audiences?: number;
  };
  strategy: {
    ok: boolean;
    id?: string;
    objective?: string;
    pillars?: unknown;
    channels?: unknown;
    approvedAt?: string | null;
  };
  personas: { ok: boolean; count?: number };
  brandBook: { ok: boolean };
  history: { ok: boolean; count?: number };
}

const PLATFORM_TONE: Record<string, string> = {
  INSTAGRAM: "bg-pink-500/10 text-pink-400 ring-pink-500/30",
  REELS: "bg-pink-500/10 text-pink-400 ring-pink-500/30",
  TIKTOK: "bg-slate-500/10 text-slate-300 ring-slate-500/30",
  FACEBOOK: "bg-blue-500/10 text-blue-400 ring-blue-500/30",
  LINKEDIN: "bg-sky-500/10 text-sky-400 ring-sky-500/30",
  YOUTUBE: "bg-rose-500/10 text-rose-400 ring-rose-500/30",
  X: "bg-zinc-500/10 text-zinc-300 ring-zinc-500/30",
};

function statusTone(status: CalendarRow["status"]): string {
  switch (status) {
    case "APPROVED": return "text-emerald-400";
    case "DRAFT": return "text-amber-400";
    case "SUPERSEDED": return "text-muted-foreground";
  }
}

function formatDayLabel(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  return day.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function parseShare(share: string): number {
  const match = /(\d+(?:\.\d+)?)\s*%/.exec(share) ?? /(\d+(?:\.\d+)?)/.exec(share);
  return match ? Number(match[1]) : 0;
}

function pillarCounts(calendar: CalendarRow): Array<{ pillar: string; count: number }> {
  if (!Array.isArray(calendar.entries)) return [];
  const counts = new Map<string, number>();
  for (const entry of calendar.entries) counts.set(entry.pillar, (counts.get(entry.pillar) ?? 0) + 1);
  return [...counts.entries()].map(([pillar, count]) => ({ pillar, count }));
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Build the 7-wide grid cell positions for a month (with leading/trailing blanks). */
function monthCells(month: string): Array<{ date: string | null; day: number | null }> {
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getDate();
  const lead = first.getUTCDay();
  const cells: Array<{ date: string | null; day: number | null }> = [];
  for (let i = 0; i < lead; i++) cells.push({ date: null, day: null });
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ date: `${month}-${String(d).padStart(2, "0")}`, day: d });
  }
  while (cells.length % 7 !== 0) cells.push({ date: null, day: null });
  return cells;
}

function emptyEntry(date: string, fallbackPillar: string): CalendarEntryRow {
  return { date, platform: "INSTAGRAM", pillar: fallbackPillar, format: "Post", hook: "", why: "" };
}

function EntryEditor({
  initial,
  pillars,
  title,
  saving,
  error,
  onCancel,
  onSave,
}: {
  initial: CalendarEntryRow;
  pillars: StrategyPillar[] | null;
  title: string;
  saving: boolean;
  error: ErrorDescription | null;
  onCancel: () => void;
  onSave: (entry: CalendarEntryRow) => void;
}) {
  const [draft, setDraft] = useState<CalendarEntryRow>(initial);
  const set = (key: keyof CalendarEntryRow, value: string) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const canSave =
    /^\d{4}-\d{2}-\d{2}$/.test(draft.date) &&
    draft.platform.trim().length > 0 &&
    draft.pillar.trim().length > 0 &&
    draft.format.trim().length > 0 &&
    draft.hook.trim().length > 0 &&
    draft.why.trim().length >= 10;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onCancel}>
      <div
        className="flex max-h-[90vh] w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-xl border border-border bg-card p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <p className="text-base font-semibold">{title}</p>
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onCancel} aria-label="Close editor">
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="entry-date">Date</Label>
            <Input id="entry-date" type="date" value={draft.date} onChange={(e) => set("date", e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="entry-platform">Platform</Label>
            <Input id="entry-platform" value={draft.platform} onChange={(e) => set("platform", e.target.value)} placeholder="INSTAGRAM" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="entry-pillar">Pillar</Label>
            {pillars && pillars.length > 0 ? (
              <select
                id="entry-pillar"
                value={pillars.some((p) => p.pillar === draft.pillar) ? draft.pillar : "__custom__"}
                onChange={(e) => set("pillar", e.target.value === "__custom__" ? draft.pillar : e.target.value)}
                className="flex h-9 w-full rounded-lg border border-input bg-white/[0.03] px-3 py-1 text-sm"
              >
                {pillars.map((p) => (
                  <option key={p.pillar} value={p.pillar}>{p.pillar}</option>
                ))}
                <option value="__custom__">Custom…</option>
              </select>
            ) : null}
            {(!pillars || pillars.length === 0 || !pillars.some((p) => p.pillar === draft.pillar)) && (
              <Input id="entry-pillar" value={draft.pillar} onChange={(e) => set("pillar", e.target.value)} placeholder="Content pillar" />
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="entry-format">Format</Label>
            <Input id="entry-format" value={draft.format} onChange={(e) => set("format", e.target.value)} placeholder="Reel / Post / Carousel…" />
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="entry-hook">Hook (max 120 chars)</Label>
          <Input id="entry-hook" value={draft.hook} maxLength={120} onChange={(e) => set("hook", e.target.value)} placeholder="Scroll-stopping angle" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="entry-why">Why (min 10 chars — cite the evidence)</Label>
          <Textarea id="entry-why" value={draft.why} onChange={(e) => set("why", e.target.value)} placeholder="Why this post, for this audience, on this platform…" />
        </div>
        {error && <ErrorNotice error={error} onRetry={() => onSave(draft)} />}
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onCancel}>Cancel</Button>
          <Button size="sm" disabled={!canSave || saving} onClick={() => onSave(draft)}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Save entry
          </Button>
        </div>
      </div>
    </div>
  );
}

function CalendarGrid({
  calendar,
  onApprove,
  approvingId,
  strategyPillars,
  viewMode,
  savingId,
  deletingId,
  onSaveEntries,
  onDeleteCalendar,
}: {
  calendar: CalendarRow;
  onApprove: (id: string) => void;
  approvingId: string | null;
  strategyPillars: StrategyPillar[] | null;
  viewMode: "month" | "list";
  savingId: string | null;
  deletingId: string | null;
  onSaveEntries: (id: string, entries: CalendarEntryRow[]) => void;
  onDeleteCalendar: (id: string) => void;
}) {
  const isDraft = calendar.status === "DRAFT";
  const entries = Array.isArray(calendar.entries) ? calendar.entries : [];
  const [editor, setEditor] = useState<{ mode: "add" | "edit"; index: number | null; value: CalendarEntryRow } | null>(null);
  const [editorError, setEditorError] = useState<ErrorDescription | null>(null);
  const fallbackPillar = strategyPillars?.[0]?.pillar ?? (entries[0]?.pillar || "General");
  const byDate = new Map<string, CalendarEntryRow[]>();
  for (const entry of entries) {
    const list = byDate.get(entry.date) ?? [];
    list.push(entry);
    byDate.set(entry.date, list);
  }
  const cells = monthCells(calendar.month);
  const total = entries.length;
  const distribution = pillarCounts(calendar);
  const maxCount = Math.max(1, ...distribution.map((d) => d.count));
  const targetShareByPillar = new Map((strategyPillars ?? []).map((p) => [p.pillar, parseShare(p.share)]));
  const saving = savingId === calendar.id;

  const openAdd = (date: string) => {
    setEditorError(null);
    setEditor({ mode: "add", index: null, value: emptyEntry(date, fallbackPillar) });
  };

  const openEdit = (index: number) => {
    setEditorError(null);
    setEditor({ mode: "edit", index, value: { ...entries[index] } });
  };

  const handleEditorSave = (value: CalendarEntryRow) => {
    // Keep the entry inside this calendar's month — the API enforces it too.
    if (!value.date.startsWith(`${calendar.month}-`)) {
      setEditorError(describeError("VALIDATION_FAILED", `Date must be inside ${calendar.month}.`));
      return;
    }
    let next: CalendarEntryRow[];
    if (editor?.mode === "edit" && editor.index !== null) {
      next = entries.map((e, i) => (i === editor.index ? value : e));
    } else {
      next = [...entries, value].sort((a, b) => a.date.localeCompare(b.date));
    }
    setEditorError(null);
    onSaveEntries(calendar.id, next);
    setEditor(null);
  };

  const handleDeleteEntry = (index: number) => {
    onSaveEntries(calendar.id, entries.filter((_, i) => i !== index));
  };

  const showGrid = viewMode === "month";
  const showList = viewMode === "list";

  return (
    <Card data-tour="content-calendar-calendar-grid">
      <CardContent className="flex flex-col gap-5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <CalendarDays className="h-4 w-4" />
            </span>
            <div className="flex min-w-0 flex-col">
              <p className="text-base font-semibold">{formatMonthLabel(calendar.month)}</p>
              <span className="text-[11px] text-muted-foreground">
                Draft created {new Date(calendar.createdAt).toLocaleString()} · {entries.length} posts
              </span>
            </div>
            <span className={cn("text-xs font-semibold uppercase tracking-wider", statusTone(calendar.status))}>{calendar.status}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isDraft && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openAdd(`${calendar.month}-01`)}
                  disabled={saving}
                >
                  <Plus className="h-4 w-4" /> Add post
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onDeleteCalendar(calendar.id)}
                  disabled={deletingId === calendar.id}
                  className="text-rose-400 hover:text-rose-300"
                >
                  {deletingId === calendar.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  Delete
                </Button>
                <Button onClick={() => onApprove(calendar.id)} disabled={approvingId === calendar.id || saving} size="sm">
                  {approvingId === calendar.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <BadgeCheck className="h-4 w-4" />}
                  Approve this calendar
                </Button>
              </>
            )}
          </div>
        </div>

        {calendar.warnings && calendar.warnings.length > 0 && (
          <div className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4">
            <span className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-amber-400">
              <TriangleAlert className="h-3.5 w-3.5" /> Gaps in the evidence
            </span>
            <ul className="list-disc pl-5 text-xs text-amber-200/80">
              {calendar.warnings.map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          </div>
        )}

        {distribution.length > 0 && (
          <div className="flex flex-col gap-2">
            <h3 className="text-xs uppercase tracking-wide text-muted-foreground">Pillar distribution ({total} entries)</h3>
            <div className="flex flex-col gap-2">
              {distribution.map((pillar) => {
                const target = targetShareByPillar.get(pillar.pillar);
                return (
                  <div key={pillar.pillar} className="flex items-center gap-3">
                    <span className="w-32 shrink-0 truncate text-xs text-foreground">{pillar.pillar}</span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${(pillar.count / maxCount) * 100}%` }} />
                    </div>
                    <span className="shrink-0 text-xs font-semibold text-primary">
                      {pillar.count} entries{target !== undefined ? ` · target ${target}%` : ""}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {showGrid && (
        <div className="grid grid-cols-7 gap-1.5">
          {WEEKDAYS.map((d, i) => (
            <div key={d} className={cn("py-1 text-center text-[10px] font-bold uppercase tracking-wider", i === 0 || i === 6 ? "text-muted-foreground" : "text-foreground")}>
              {d}
            </div>
          ))}
          {cells.map((cell, i) => {
            const dayEntries = cell.date ? byDate.get(cell.date) ?? [] : [];
            return (
              <div
                key={i}
                className={cn(
                  "group flex min-h-[76px] flex-col gap-1 rounded-lg border border-border/60 bg-card p-1.5",
                  cell.date === null && "bg-secondary/30 opacity-40",
                  dayEntries.length > 0 && "ring-1 ring-primary/20"
                )}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold text-muted-foreground">{cell.day}</span>
                  <div className="flex items-center gap-1">
                    {dayEntries.length > 1 && <span className="text-[9px] font-semibold text-primary">+{dayEntries.length - 1}</span>}
                    {isDraft && cell.date && (
                      <button
                        type="button"
                        aria-label={`Add post on ${cell.date}`}
                        onClick={() => openAdd(cell.date!)}
                        className="hidden h-4 w-4 items-center justify-center rounded bg-primary/10 text-primary group-hover:inline-flex"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
                {dayEntries.slice(0, 2).map((entry) => {
                  const globalIndex = entries.indexOf(entry);
                  return (
                    <button
                      key={entry.date + entry.platform + entry.hook + globalIndex}
                      type="button"
                      onClick={() => isDraft && openEdit(globalIndex)}
                      title={isDraft ? "Click to edit" : entry.hook}
                      className="rounded bg-secondary/60 px-1.5 py-1 text-left hover:bg-secondary"
                    >
                      <span className="truncate text-[9px] font-bold uppercase tracking-wide text-muted-foreground">{entry.platform}-{entry.format.slice(0, 3)}</span>
                      <p className="mt-0.5 line-clamp-2 text-[10px] font-medium leading-tight text-foreground">{entry.hook}</p>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
        )}

        {(showList || total === 0) && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs uppercase tracking-wide text-muted-foreground">Entries — day by day</h3>
              {isDraft && (
                <Button variant="ghost" size="sm" onClick={() => openAdd(`${calendar.month}-01`)} disabled={saving}>
                  <Plus className="h-3.5 w-3.5" /> Add post
                </Button>
              )}
            </div>
            {total === 0 && (
              <p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                No posts yet — click Add post to plan the first one manually, or Generate calendar for an AI draft.
              </p>
            )}
            <div className="flex flex-col gap-2">
              {entries.map((entry, index) => (
                <div key={entry.date + entry.platform + entry.hook + index} className="flex flex-col gap-1 rounded-lg border border-border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">{formatDayLabel(entry.date)}</span>
                    <div className="flex items-center gap-2">
                      <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ring-1", PLATFORM_TONE[entry.platform] ?? "bg-secondary text-muted-foreground ring-border")}>
                        {entry.platform}
                      </span>
                      {isDraft && (
                        <>
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(index)} aria-label={`Edit post on ${entry.date}`}>
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-7 w-7 text-rose-400 hover:text-rose-300" onClick={() => handleDeleteEntry(index)} aria-label={`Delete post on ${entry.date}`}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                  <p className="text-xs font-medium leading-relaxed text-foreground">{entry.hook}</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-medium text-primary">{entry.pillar}</span>
                    <span className="text-[10px] text-muted-foreground">· {entry.format}</span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">{entry.why}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {saving && <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving changes…</p>}

        {!isDraft && (
          <p className="rounded-lg bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">
            This calendar is {calendar.status} and locked. Generate the month again to get an editable draft.
          </p>
        )}

        {calendar.status === "APPROVED" && calendar.approvedAt && (
          <p className="text-xs text-muted-foreground">Approved {new Date(calendar.approvedAt).toLocaleString()} — the plan future content generation follows.</p>
        )}

        {editor && (
          <EntryEditor
            initial={editor.value}
            pillars={strategyPillars}
            title={editor.mode === "add" ? `Add post — ${editor.value.date}` : `Edit post — ${editor.value.date}`}
            saving={saving}
            error={editorError}
            onCancel={() => { setEditor(null); setEditorError(null); }}
            onSave={handleEditorSave}
          />
        )}
      </CardContent>
    </Card>
  );
}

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
            <Link href="/social-accounts" className={buttonVariants({ size: "sm" })}>
              Connect an account
            </Link>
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
                  <Link href="/personas" className="font-medium text-primary hover:underline">Generate personas</Link>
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