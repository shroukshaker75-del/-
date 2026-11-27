"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CalendarPlus, Loader2, Trash2, Wand2 } from "lucide-react";
import { getOrgId } from "@/lib/org-client";
import { cn } from "@/lib/utils";

interface AccountRow {
  id: string;
  platform: string;
  username: string | null;
}

interface Schedule {
  id: string;
  name: string;
  prompt: string;
  style: string;
  kind?: string | null;
  assetType?: string | null;
  subjectKind?: string | null;
  subjectId?: string | null;
  platforms: string[];
  accountIds: string[];
  caption: string | null;
  hashtags: string[];
  recurrence: string;
  customDates: string[];
  durationSeconds: number;
  startAt: string;
  nextRunAt: string;
  enabled: boolean;
  runCount: number;
  lastRunAt: string | null;
  lastStatus: string | null;
  lastError?: { code?: string; platform?: string | null; retryable?: boolean; fix?: string; slotIso?: string } | null;
}

interface SubjectRow {
  id: string;
  name: string;
}

const STYLES = [
  "Natural",
  "Funny",
  "Cinematic",
  "Luxury",
  "Educational",
  "Behind-scenes",
  "Testimonial",
  "Trending",
] as const;

const VIDEO_DESTINATIONS = ["All connected", "TikTok", "Instagram", "YouTube", "Single account"] as const;
const TEXT_DESTINATIONS = ["Facebook", "X", "LinkedIn", "Single account"] as const;

function nextTopHourLocal(): string {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setMinutes(0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function authHeaders(json?: boolean): Record<string, string> {
  const h: Record<string, string> = { "x-organization-id": getOrgId() };
  if (json) h["Content-Type"] = "application/json";
  return h;
}

// ─── Recurring autopilot: video reels + hourly text posts ─────────────────────
// Server-side: schedules live in AutomationSchedule and run in the worker every
// minute, so they survive tab close. VIDEO_REEL = one generated reel per tick.
// TEXT_POST = one AI copy per tick (Facebook/X/LinkedIn) via content pipeline.
export function RecurringAutopilot() {
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [products, setProducts] = useState<SubjectRow[]>([]);
  const [services, setServices] = useState<SubjectRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [kind, setKind] = useState<"VIDEO_REEL" | "TEXT_POST">("VIDEO_REEL");
  const [prompt, setPrompt] = useState("");
  const [style, setStyle] = useState("Natural");
  const [destination, setDestination] = useState("All connected");
  const [accountId, setAccountId] = useState("");
  const [subjectKind, setSubjectKind] = useState<"CUSTOM" | "PRODUCT" | "SERVICE">("CUSTOM");
  const [subjectId, setSubjectId] = useState("");
  const [recurrence, setRecurrence] = useState<"HOURLY" | "DAILY" | "CUSTOM">("HOURLY");
  const [startAt, setStartAt] = useState(nextTopHourLocal);
  const [customDates, setCustomDates] = useState<string[]>([nextTopHourLocal()]);
  const [caption, setCaption] = useState("");
  const [hashtags, setHashtags] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editPrompt, setEditPrompt] = useState("");
  const [editSubjectKind, setEditSubjectKind] = useState<"CUSTOM" | "PRODUCT" | "SERVICE">("CUSTOM");
  const [editSubjectId, setEditSubjectId] = useState("");
  const [editError, setEditError] = useState<string | null>(null);

  const subjectLabel = (s: Schedule): string | null => {
    if (!s.subjectKind || s.subjectKind === "CUSTOM") return null;
    if (!s.subjectId) return s.subjectKind === "PRODUCT" ? "product (any)" : "service (any)";
    const list = s.subjectKind === "PRODUCT" ? products : services;
    const found = list.find((x) => x.id === s.subjectId);
    return `${s.subjectKind === "PRODUCT" ? "product" : "service"}: ${found?.name ?? s.subjectId.slice(0, 8)}`;
  };

  const startEdit = (s: Schedule) => {
    setEditingId(s.id);
    setEditPrompt(s.prompt);
    setEditSubjectKind((s.subjectKind as "CUSTOM" | "PRODUCT" | "SERVICE") ?? "CUSTOM");
    setEditSubjectId(s.subjectId ?? "");
    setEditError(null);
  };

  const saveEdit = async () => {
    if (!editingId || editPrompt.trim().length < 10) return;
    setBusyId(editingId);
    setEditError(null);
    try {
      const res = await fetch(`/api/automation-schedules/${editingId}`, {
        method: "PATCH",
        headers: authHeaders(true),
        body: JSON.stringify({
          prompt: editPrompt.trim(),
          subjectKind: editSubjectKind,
          ...(editSubjectId ? { subjectId: editSubjectId } : { subjectId: "" }),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Update failed");
      setEditingId(null);
      await load();
    } catch (e) {
      setEditError(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusyId(null);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, a, p, sv] = await Promise.all([
        fetch("/api/automation-schedules", { headers: authHeaders() }).then((r) => r.json()),
        fetch("/api/social-accounts", { headers: authHeaders() }).then((r) => r.json()).catch(() => null),
        fetch("/api/business-brain/products", { headers: authHeaders() }).then((r) => r.json()).catch(() => null),
        fetch("/api/business-brain/services", { headers: authHeaders() }).then((r) => r.json()).catch(() => null),
      ]);
      setSchedules(s.schedules ?? []);
      const flat: AccountRow[] = ((a?.platforms ?? []) as { platform: string; accounts: { id: string; username: string | null }[] }[]).flatMap(
        (p) => p.accounts.map((x) => ({ id: x.id, platform: p.platform, username: x.username })),
      );
      setAccounts(flat);
      if (flat.length > 0) setAccountId((v) => v || flat[0].id);
      setProducts(((p?.products ?? p?.items ?? []) as { id: string; name: string }[]).map((x) => ({ id: x.id, name: x.name })));
      setServices(((sv?.services ?? sv?.items ?? []) as { id: string; name: string }[]).map((x) => ({ id: x.id, name: x.name })));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep destination valid when switching kind.
  useEffect(() => {
    if (kind === "VIDEO_REEL" && !VIDEO_DESTINATIONS.includes(destination as never)) setDestination("All connected");
    if (kind === "TEXT_POST" && !TEXT_DESTINATIONS.includes(destination as never)) setDestination("Facebook");
  }, [kind, destination]);

  const assetTypeFor = (): string | null => {
    if (kind !== "TEXT_POST") return null;
    if (destination === "Facebook") return "FACEBOOK_POST";
    if (destination === "X") return "X_POST";
    if (destination === "LinkedIn") return "LINKEDIN_POST";
    if (destination === "Single account") {
      const acc = accounts.find((x) => x.id === accountId);
      const p = (acc?.platform ?? "").toUpperCase();
      if (p.includes("FACEBOOK")) return "FACEBOOK_POST";
      if (p === "X" || p.includes("TWITTER")) return "X_POST";
      return "LINKEDIN_POST";
    }
    return null;
  };

  const platformsFor = (): string[] => {
    if (kind === "TEXT_POST") {
      if (destination === "Single account") {
        const acc = accounts.find((x) => x.id === accountId);
        const p = (acc?.platform ?? "").toUpperCase();
        if (p.includes("FACEBOOK")) return ["Facebook"];
        if (p === "X" || p.includes("TWITTER")) return ["X"];
        if (p.includes("LINKED")) return ["LinkedIn"];
        return ["Facebook"];
      }
      return [destination];
    }
    if (destination === "All connected") return ["TikTok", "Instagram", "YouTube"];
    if (destination === "Single account") {
      const acc = accounts.find((x) => x.id === accountId);
      if (!acc) return ["TikTok"];
      const p = acc.platform.toUpperCase();
      if (p.includes("TIKTOK")) return ["TikTok"];
      if (p.includes("INSTA")) return ["Instagram"];
      return ["YouTube"];
    }
    return [destination];
  };

  const create = async () => {
    if (prompt.trim().length < 10 || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/automation-schedules", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          prompt: prompt.trim(),
          style,
          kind,
          ...(kind === "TEXT_POST" && assetTypeFor() ? { assetType: assetTypeFor() } : {}),
          ...(subjectKind !== "CUSTOM" ? { subjectKind } : {}),
          ...(subjectKind !== "CUSTOM" && subjectId ? { subjectId } : {}),
          platforms: platformsFor(),
          ...(destination === "Single account" && accountId ? { accountIds: [accountId] } : {}),
          ...(caption.trim() ? { caption: caption.trim() } : {}),
          ...(hashtags.trim()
            ? { hashtags: hashtags.split(/[,\s]+/).map((t) => t.replace(/^#+/, "")).filter(Boolean) }
            : {}),
          recurrence,
          ...(recurrence === "CUSTOM" ? { customDates } : {}),
          startAt,
          enabled: true,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? body.message ?? "Create failed");
      setPrompt("");
      setCaption("");
      setHashtags("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Create failed");
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (s: Schedule) => {
    setBusyId(s.id);
    try {
      await fetch(`/api/automation-schedules/${s.id}`, {
        method: "PATCH",
        headers: authHeaders(true),
        body: JSON.stringify({ enabled: !s.enabled }),
      });
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (s: Schedule) => {
    setBusyId(s.id);
    try {
      await fetch(`/api/automation-schedules/${s.id}`, { method: "DELETE", headers: authHeaders() });
      await load();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="rounded-2xl border border-indigo-500/25 bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-bold">Recurring autopilot — reels + hourly posts</p>
        <span className="rounded-md bg-indigo-500/10 px-2 py-0.5 text-[11px] text-indigo-500">
          Worker-run · survives tab close
        </span>
        <Link href="/calendar" className="ml-auto text-xs text-indigo-500 hover:underline">
          Open calendar →
        </Link>
        <Link href="/published" className="text-xs text-indigo-500 hover:underline">
          Published →
        </Link>
        <Link href="/agents/activity" className="text-xs text-indigo-500 hover:underline">
          Agent activity →
        </Link>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Video reels (TikTok / Instagram / YouTube) or hourly text posts (Facebook / X / LinkedIn). One tick = one fresh creative. Failures land here with a fix, plus an alert and a recommendation.
      </p>

      <div className="mt-3 flex flex-col gap-3">
        <div className="grid gap-1">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={2}
            maxLength={2000}
            placeholder="Hint — e.g. My coffee subscription for busy parents, warm tone (min 10 chars)"
            aria-label="Autopilot hint"
            aria-describedby="autopilot-hint-help"
            className="min-h-16 rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none"
          />
          <div id="autopilot-hint-help" className="flex items-start justify-between gap-3 text-[11px]">
            <span className={prompt.trim().length > 0 && prompt.trim().length < 10 ? "text-amber-600" : "text-muted-foreground"}>
              {prompt.trim().length > 0 && prompt.trim().length < 10
                ? "Add a little more — at least 10 characters."
                : "Tell the AI what to post about."}
            </span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{prompt.length}/2000</span>
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <label className="grid gap-1 text-xs font-medium">What to post
            <select value={kind} onChange={(e) => setKind(e.target.value as "VIDEO_REEL" | "TEXT_POST")} aria-label="Post type" className="h-9 rounded-md border border-input bg-transparent px-2 font-normal">
              <option value="VIDEO_REEL">Video reel (TikTok / IG / YT)</option>
              <option value="TEXT_POST">Text post (Facebook / X / LinkedIn)</option>
            </select>
          </label>
          <label className="grid gap-1 text-xs font-medium">Video style
            <select value={style} onChange={(e) => setStyle(e.target.value)} aria-label="Video style" className="h-9 rounded-md border border-input bg-transparent px-2 font-normal">
              {STYLES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-medium">Post to
            <select value={destination} onChange={(e) => setDestination(e.target.value)} aria-label="Destination" className="h-9 rounded-md border border-input bg-transparent px-2 font-normal">
              {(kind === "VIDEO_REEL" ? VIDEO_DESTINATIONS : TEXT_DESTINATIONS).map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <label className="grid gap-1 text-xs font-medium">Repeat
            <select value={recurrence} onChange={(e) => setRecurrence(e.target.value as "HOURLY" | "DAILY" | "CUSTOM")} aria-label="Recurrence" className="h-9 rounded-md border border-input bg-transparent px-2 font-normal">
              <option value="HOURLY">Every hour</option>
              <option value="DAILY">Every day</option>
              <option value="CUSTOM">Pick dates</option>
            </select>
          </label>
          {kind === "TEXT_POST" && assetTypeFor() && (
            <p className="text-[11px] text-muted-foreground">
              Copy type: {assetTypeFor()?.replace(/_/g, " ")} · AI writes it from your prompt{subjectKind !== "CUSTOM" ? " + the selected item below" : ""}, then posts it hourly.
            </p>
          )}
          <label className="grid gap-1 text-xs font-medium">About
            <select value={subjectKind} onChange={(e) => { setSubjectKind(e.target.value as "CUSTOM" | "PRODUCT" | "SERVICE"); setSubjectId(""); }} aria-label="Subject type" className="h-9 rounded-md border border-input bg-transparent px-2 font-normal">
              <option value="CUSTOM">Anything (prompt only)</option>
              <option value="PRODUCT">A product (e.g. your wallet)</option>
              <option value="SERVICE">A service</option>
            </select>
          </label>
          {subjectKind === "PRODUCT" && (
            <label className="grid gap-1 text-xs font-medium">Product — the reel/post is about this
              <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} aria-label="Product" className="h-9 rounded-md border border-input bg-transparent px-2 font-normal">
                <option value="">Pick a product…</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          )}
          {subjectKind === "SERVICE" && (
            <label className="grid gap-1 text-xs font-medium">Service — the reel/post is about this
              <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} aria-label="Service" className="h-9 rounded-md border border-input bg-transparent px-2 font-normal">
                <option value="">Pick a service…</option>
                {services.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          )}
        </div>

        {destination === "Single account" && (
          <label className="grid gap-1 text-xs font-medium">Page / account
            <select value={accountId} onChange={(e) => setAccountId(e.target.value)} aria-label="Social account" className="h-9 rounded-md border border-input bg-transparent px-2 font-normal">
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.platform} — @{a.username ?? a.id.slice(0, 6)}</option>)}
            </select>
          </label>
        )}

        {recurrence === "CUSTOM" ? (
          <div className="flex flex-col gap-2">
            {customDates.map((d, i) => (
              <div key={i} className="flex gap-2">
                <input
                  type="datetime-local"
                  value={d}
                  onChange={(e) => setCustomDates((prev) => prev.map((v, j) => (j === i ? e.target.value : v)))}
                  aria-label={`Slot ${i + 1} date`}
                  className="h-9 flex-1 rounded-md border border-input bg-transparent px-2 text-sm"
                />
                <button onClick={() => setCustomDates((prev) => prev.filter((_, j) => j !== i))} disabled={customDates.length <= 1} className="rounded-md border border-border px-2 text-xs disabled:opacity-40">
                  Remove
                </button>
              </div>
            ))}
            {customDates.length < 24 && (
              <button onClick={() => setCustomDates((prev) => [...prev, nextTopHourLocal()])} className="flex items-center gap-1 text-xs text-indigo-500">
                <CalendarPlus className="h-3.5 w-3.5" /> Add date
              </button>
            )}
          </div>
        ) : (
          <label className="grid gap-1 text-xs font-medium">Start at
            <input
              type="datetime-local"
              value={startAt}
              onChange={(e) => setStartAt(e.target.value)}
              aria-label="Start date and time"
              className="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
            />
          </label>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          <label className="grid gap-1 text-xs font-medium">Post text (optional — AI caption otherwise)
            <input value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="e.g. Fresh roast drop is live" maxLength={2200} className="h-9 rounded-md border border-input bg-transparent px-3 font-normal" />
          </label>
          <label className="grid gap-1 text-xs font-medium">Hashtags (optional, comma separated)
            <input value={hashtags} onChange={(e) => setHashtags(e.target.value)} placeholder="e.g. coffee, morningbrew" className="h-9 rounded-md border border-input bg-transparent px-3 font-normal" />
          </label>
        </div>

        {accounts.length === 0 && !loading && (
          <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-xs text-amber-600">
            No social account connected — <Link href="/social-accounts" className="underline">connect one first</Link>, or slots will fail at dispatch.
          </p>
        )}

        <button
          onClick={() => void create()}
          disabled={saving || prompt.trim().length < 10}
          className="flex h-10 items-center justify-center gap-2 rounded-lg bg-indigo-600 text-sm font-medium text-white disabled:opacity-40"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
          Start recurring autopilot
        </button>
        {error && <p className="text-xs text-rose-500">{error}</p>}
      </div>

      <div className="mt-4 flex flex-col gap-2">
        <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
          Schedules ({schedules.length})
        </p>
        {loading ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…</p>
        ) : schedules.length === 0 ? (
          <p className="text-xs text-muted-foreground">No recurring schedules yet — start one above. Slots land in the Campaign Calendar.</p>
        ) : (
          schedules.map((s) => (
            <div key={s.id} className={cn("rounded-xl border border-border p-2.5 text-xs", !s.enabled && "opacity-60")}>
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{s.name} · {(s.kind ?? "VIDEO_REEL") === "TEXT_POST" ? (s.assetType ?? "post") : s.style} · {s.recurrence === "CUSTOM" ? `${s.customDates.length} dates` : s.recurrence === "HOURLY" ? "hourly" : "daily"}</p>
                  <p className="truncate text-muted-foreground">
                    → {(s.platforms ?? []).join(" + ")}{s.accountIds.length > 0 ? " · 1 account" : " · all accounts"} · next {s.enabled ? new Date(s.nextRunAt).toLocaleString() : "paused"} · {s.runCount} runs
                  </p>
                  {subjectLabel(s) && <p className="truncate text-indigo-500">About {subjectLabel(s)}</p>}
                  <p className="truncate text-muted-foreground" title={s.prompt}>Hint: {s.prompt.slice(0, 120)}{s.prompt.length > 120 ? "…" : ""}</p>
                  {s.lastStatus && <p className={cn("truncate", s.lastStatus.startsWith("FAILED") ? "text-rose-500" : "text-emerald-600")}>{s.lastStatus}</p>}
                  {s.lastError?.fix && (
                    <p className="mt-0.5 text-muted-foreground">
                      Fix: {s.lastError.fix}{" "}
                      <Link href="/agents/activity" className="underline">activity</Link>
                      {" · "}
                      <Link href="/intelligence/recommendations" className="underline">recommendation</Link>
                      {" · "}
                      <Link href="/published" className="underline">published</Link>
                    </p>
                  )}
                </div>
                <button
                  onClick={() => void toggle(s)}
                  disabled={busyId === s.id}
                  className={cn("relative h-6 w-11 shrink-0 rounded-full", s.enabled ? "bg-emerald-500" : "bg-muted")}
                  aria-label={s.enabled ? "Pause schedule" : "Resume schedule"}
                >
                  <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white", s.enabled ? "left-[22px]" : "left-0.5")} />
                </button>
                <button onClick={() => (editingId === s.id ? setEditingId(null) : startEdit(s))} disabled={busyId === s.id} aria-label="Change what this schedule posts about" className="rounded-md bg-accent px-2 py-1 font-medium disabled:opacity-50">
                  {editingId === s.id ? "Close" : "Change"}
                </button>
                <button onClick={() => void remove(s)} disabled={busyId === s.id} aria-label="Delete schedule" className="text-muted-foreground hover:text-rose-500">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              {editingId === s.id && (
                <div className="mt-2 flex flex-col gap-2 rounded-lg border border-border p-2">
                  <label className="grid gap-1 text-xs font-medium">Hint / brief
                    <textarea value={editPrompt} onChange={(e) => setEditPrompt(e.target.value)} rows={2} className="rounded-md border border-input bg-transparent px-2 py-1 font-normal" />
                  </label>
                  <div className="grid gap-2 md:grid-cols-2">
                    <label className="grid gap-1 text-xs font-medium">About
                      <select value={editSubjectKind} onChange={(e) => { setEditSubjectKind(e.target.value as "CUSTOM" | "PRODUCT" | "SERVICE"); setEditSubjectId(""); }} className="h-9 rounded-md border border-input bg-transparent px-2 font-normal">
                        <option value="CUSTOM">Anything (prompt only)</option>
                        <option value="PRODUCT">A product</option>
                        <option value="SERVICE">A service</option>
                      </select>
                    </label>
                    {editSubjectKind === "PRODUCT" && (
                      <label className="grid gap-1 text-xs font-medium">Product
                        <select value={editSubjectId} onChange={(e) => setEditSubjectId(e.target.value)} className="h-9 rounded-md border border-input bg-transparent px-2 font-normal">
                          <option value="">Any product</option>
                          {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                      </label>
                    )}
                    {editSubjectKind === "SERVICE" && (
                      <label className="grid gap-1 text-xs font-medium">Service
                        <select value={editSubjectId} onChange={(e) => setEditSubjectId(e.target.value)} className="h-9 rounded-md border border-input bg-transparent px-2 font-normal">
                          <option value="">Any service</option>
                          {services.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                      </label>
                    )}
                  </div>
                  {editError && <p className="text-xs text-rose-500">{editError}</p>}
                  <div className="flex gap-2">
                    <button onClick={() => void saveEdit()} disabled={busyId === s.id || editPrompt.trim().length < 10} className="rounded-md bg-indigo-600 px-3 py-1.5 font-medium text-white disabled:opacity-50">
                      {busyId === s.id ? "Saving…" : "Save changes"}
                    </button>
                    <button onClick={() => setEditingId(null)} className="rounded-md bg-accent px-3 py-1.5 font-medium">Cancel</button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">Next slots use the new brief immediately — already-queued posts are untouched.</p>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
