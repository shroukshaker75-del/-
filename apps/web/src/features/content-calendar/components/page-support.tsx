"use client";


import { useState } from "react";

import { BadgeCheck, CalendarDays, Loader2, Pencil, Plus, Trash2, TriangleAlert, X } from "lucide-react";

import "next/link";

import { formatMonthLabel } from "@ai-marketing-os/domain/client";

import "@/components/PageHeader";

import { ErrorNotice } from "@/components/ErrorNotice";

import { Button } from "@/components/ui/button";

import { Card, CardContent } from "@/components/ui/card";

import { Input } from "@/components/ui/input";

import { Label } from "@/components/ui/label";

import { Textarea } from "@/components/ui/textarea";

import { describeError, type ErrorDescription } from "@/shared/errors/guidance";

import "@/features/workspace/hooks/selection";

import { cn } from "@/shared/utils";


export interface CalendarEntryRow {
  date: string;
  platform: string;
  pillar: string;
  format: string;
  hook: string;
  why: string;
}


export interface CalendarRow {
  id: string;
  month: string;
  status: "DRAFT" | "APPROVED" | "SUPERSEDED";
  entries: CalendarEntryRow[] | null;
  warnings: string[] | null;
  approvedAt: string | null;
  createdAt: string;
}


export interface StrategyPillar {
  pillar: string;
  share: string;
}


export interface Readiness {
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


export const PLATFORM_TONE: Record<string, string> = {
  INSTAGRAM: "bg-pink-500/10 text-pink-400 ring-pink-500/30",
  REELS: "bg-pink-500/10 text-pink-400 ring-pink-500/30",
  TIKTOK: "bg-slate-500/10 text-slate-300 ring-slate-500/30",
  FACEBOOK: "bg-blue-500/10 text-blue-400 ring-blue-500/30",
  LINKEDIN: "bg-sky-500/10 text-sky-400 ring-sky-500/30",
  YOUTUBE: "bg-rose-500/10 text-rose-400 ring-rose-500/30",
  X: "bg-zinc-500/10 text-zinc-300 ring-zinc-500/30",
};


export function statusTone(status: CalendarRow["status"]): string {
  switch (status) {
    case "APPROVED": return "text-emerald-400";
    case "DRAFT": return "text-amber-400";
    case "SUPERSEDED": return "text-muted-foreground";
  }
}


export function formatDayLabel(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  return day.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}


export function parseShare(share: string): number {
  const match = /(\d+(?:\.\d+)?)\s*%/.exec(share) ?? /(\d+(?:\.\d+)?)/.exec(share);
  return match ? Number(match[1]) : 0;
}


export function pillarCounts(calendar: CalendarRow): Array<{ pillar: string; count: number }> {
  if (!Array.isArray(calendar.entries)) return [];
  const counts = new Map<string, number>();
  for (const entry of calendar.entries) counts.set(entry.pillar, (counts.get(entry.pillar) ?? 0) + 1);
  return [...counts.entries()].map(([pillar, count]) => ({ pillar, count }));
}


export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];


/** Build the 7-wide grid cell positions for a month (with leading/trailing blanks). */
export function monthCells(month: string): Array<{ date: string | null; day: number | null }> {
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


export function emptyEntry(date: string, fallbackPillar: string): CalendarEntryRow {
  return { date, platform: "INSTAGRAM", pillar: fallbackPillar, format: "Post", hook: "", why: "" };
}


export function EntryEditor({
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


export function CalendarGrid({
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
