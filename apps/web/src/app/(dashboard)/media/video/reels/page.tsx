"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BadgeCheck,
  Bolt,
  CalendarPlus,
  Check,
  Clapperboard,
  Download,
  Loader2,
  RefreshCw,
  Scissors,
  Send,
  ShieldCheck,
  Signal,
  Sparkles,
  Trash2,
  Wand2,
  Wifi,
  BatteryFull,
} from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { ErrorNotice } from "@/components/ErrorNotice";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Textarea } from "@/components/ui/textarea";
import { ReelEditorEngine } from "./ReelEditorEngine";
import { RemotionPreviewLoader } from "@/components/editor/RemotionPreviewLoader";
import { Select } from "@/components/ui/select";
import { toErrorDescription, describeError, type ErrorDescription } from "@/lib/error-guidance";
import { getOrgId } from "@/lib/org-client";
import { usePersistentState } from "@/lib/persistent-state";

// ─── Reels / Shorts — AI generator studio ────────────────────────────────────
// Prompt → /api/media/video/ai-shorts, three real engines in order:
//   1. short-video-maker MCP server (:3123),
//   2. local viral engine (Pexels footage + neural voiceover + TikTok-style
//      burned word captions),
//   3. Pexels + Gemini fallback (GEMINI_API_KEY plans queries + caption,
//      PEXELS_API_KEY supplies the portrait stock clip).
// Cutting reels out of YOUR OWN footage (YouTube / upload → Whisper + LLM
// hooks + ffmpeg) lives under Repurpose → "Video to Reels". Sidebar + top
// bar untouched (dashboard layout owns them).

interface ViralShort {
  id: string;
  status: string;
  url: string | null;
  prompt: string | null;
  meta: {
    source?: string;
    caption?: string | null;
    hashtags?: string[];
    voiceLang?: string | null;
    voice?: string | null;
    voiceover?: boolean;
    captionsBurned?: boolean;
    durationSeconds?: number;
    pexelsUrl?: string | null;
    videographer?: string | null;
  } | null;
  error: string | null;
  createdAt: string;
}

interface SocialAccount {
  id: string;
  platform: string;
  username: string | null;
}

const ENGINE_LABEL: Record<string, string> = {
  "short-video-maker": "MCP Studio",
  viral: "Viral Engine",
  pexels: "Pexels + Gemini",
  agnes: "Agnes Diffusion",
};

export default function ReelsStudioPage() {
  const router = useRouter();
  // Draft inputs persist so a refresh never wipes the brief. Reels rows
  // persist server-side and reload via loadShorts.
  const [prompt, setPrompt] = usePersistentState("reels-studio:prompt", "");
  const [duration, setDuration] = usePersistentState<number>(
    "reels-studio:duration",
    15,
  );
  const [renderEngine, setRenderEngine] = usePersistentState<"auto" | "agnes">(
    "reels-studio:renderEngine",
    "auto",
  );
  const [voiceover, setVoiceover] = usePersistentState(
    "reels-studio:voiceover",
    true,
  );
  const [captions, setCaptions] = usePersistentState(
    "reels-studio:captions",
    true,
  );
  const [generating, setGenerating] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [dispatchNote, setDispatchNote] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [shorts, setShorts] = useState<ViralShort[]>([]);
  const [selectedShortId, setSelectedShortId] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [hashtags, setHashtags] = useState<string[]>([]);
  const [engine, setEngine] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<ErrorDescription | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ViralShort | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [scheduleFor, setScheduleFor] = useState(() => {
    // Default to next top-of-hour so "Direct Dispatch" actually schedules
    // in the future instead of silently using `new Date()` server-side.
    const d = new Date(Date.now() + 60 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  });
  const editorRef = useRef<HTMLDivElement | null>(null);
  const [trimStart, setTrimStart] = useState("0");
  const [trimEnd, setTrimEnd] = useState("");
  const [editCaption, setEditCaption] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  // Bumped after every save/insert so preview videos reload fresh bytes
  // instead of showing the pre-edit cached file.
  const [mediaVersion, setMediaVersion] = useState(0);

  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [enabledPlatforms, setEnabledPlatforms] = useState<string[]>(["TikTok", "Instagram"]);

  const loadShorts = useCallback(async () => {
    try {
      const res = await fetch("/api/media/video/ai-shorts", {
        headers: { "x-organization-id": getOrgId() },
      });
      if (res.ok) {
        const body = (await res.json()) as { shorts?: ViralShort[] };
        setShorts(body.shorts ?? []);
      }
    } catch {
      // best-effort
    }
  }, []);

  const loadAccounts = useCallback(async () => {
    try {
      const res = await fetch("/api/social-accounts", {
        headers: { "x-organization-id": getOrgId() },
      });
      if (res.ok) {
        const body = (await res.json()) as {
          platforms?: { platform: string; accounts: { id: string; username: string | null }[] }[];
        };
        setAccounts(
          (body.platforms ?? []).flatMap((p) =>
            p.accounts.map((a) => ({ id: a.id, platform: p.platform, username: a.username })),
          ),
        );
      }
    } catch {
      // best-effort
    }
  }, []);

  useEffect(() => {
    void loadShorts();
    void loadAccounts();
  }, [loadShorts, loadAccounts]);

  const selectedShort = shorts.find((s) => s.id === selectedShortId) ?? shorts[0] ?? null;
  useEffect(() => {
    if (!selectedShort) return;
    const freshCaption = selectedShort.meta?.caption ?? selectedShort.prompt ?? "";
    setCaption(freshCaption);
    setHashtags(
      Array.isArray(selectedShort.meta?.hashtags)
        ? selectedShort.meta.hashtags.filter((t): t is string => typeof t === "string")
        : [],
    );
    setEngine(typeof selectedShort.meta?.source === "string" ? selectedShort.meta.source : null);
    // The editor edits a different video once you switch reels — refresh its
    // caption and trim to the newly generated values so nothing goes stale.
    if (editorOpen) {
      setEditCaption(freshCaption);
      setTrimStart("0");
      setTrimEnd("");
    }
  }, [selectedShort?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const generate = async () => {
    if (prompt.trim().length < 10 || generating) return;
    setGenerating(true);
    setError(null);
    setNotice(null);
    try {
      // Agnes diffusion route renders asynchronously (202 → PENDING → poll
      // completes the row); the studio chain posts synchronously. Both persist
      // an INSTAGRAM_REEL row that this page's gallery surface.
      const endpoint =
        renderEngine === "agnes" ? "/api/media/video/agnes" : "/api/media/video/ai-shorts";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify(
          renderEngine === "agnes"
            ? {
                prompt: prompt.trim(),
                aspectRatio: "9:16",
                targetSeconds: duration,
                captions,
                captionsText: prompt.trim(),
                rowType: "INSTAGRAM_REEL",
              }
            : {
                prompt: prompt.trim(),
                durationSeconds: duration,
                aspectRatio: "9:16",
                voiceover,
                captions,
              },
        ),
      });
      const body = (await res.json()) as {
        assetId?: string;
        engine?: string;
        caption?: string | null;
        narration?: string | null;
        hashtags?: string[];
        warning?: string;
        voiceLang?: string | null;
        scenes?: number;
        actualDurationSeconds?: number;
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        setError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Reel generation failed." }));
        return;
      }
      if (body.caption) setCaption(body.caption);
      if (body.hashtags) setHashtags(body.hashtags);
      setEngine(renderEngine === "agnes" ? "agnes" : (body.engine ?? null));
      // Silent-fallback (or captions-missing) warning — explains "no voice /
      // no text" instead of leaving a mystery silent clip.
      if (body.warning) {
        const extra = body.engine === "viral" && (body.voiceLang || body.actualDurationSeconds || body.scenes)
          ? ` Voice: ${body.voiceLang ?? (voiceover ? "auto" : "off")} · ${body.scenes && body.scenes > 1 ? `${body.scenes} scenes · ` : ""}${body.actualDurationSeconds ? `Rendered ${body.actualDurationSeconds.toFixed(1)}s.` : ""}`
          : body.engine === "viral" && body.actualDurationSeconds
            ? ` Rendered ${body.actualDurationSeconds.toFixed(1)}s.`
            : "";
        setNotice(`${body.warning}${extra}`);
      } else if (body.engine === "viral" && (body.voiceLang || body.actualDurationSeconds || body.scenes)) {
        setNotice(
          `AI voiceover: ${body.narration ? "script written by AI" : (body.voiceLang ?? "auto")} · Caption follows the voiceover · ${body.scenes && body.scenes > 1 ? `${body.scenes} scenes · ` : ""}Rendered ${body.actualDurationSeconds ? `${body.actualDurationSeconds.toFixed(1)}s (requested ${duration}s)` : `${duration}s`}.`,
        );
      }
      setPrompt("");
      await loadShorts();
      if (body.assetId) setSelectedShortId(body.assetId);
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not reach the short-video engine." }));
    } finally {
      setGenerating(false);
    }
  };

  const togglePlatform = (name: string) =>
    setEnabledPlatforms((cur) => (cur.includes(name) ? cur.filter((p) => p !== name) : [...cur, name]));

  // Direct Dispatch: stage the selected reel into the publishing calendar as a
  // SCHEDULED PublishTarget slot for each enabled, connected channel, then land
  // on the Campaign Calendar (/calendar) where the slot renders.
  const dispatch = async () => {
    if (!selectedShort || dispatching) return;
    setDispatching(true);
    setDispatchNote(null);
    setError(null);
    try {
      const scheduledFor = scheduleFor ? new Date(scheduleFor).toISOString() : undefined;
      const res = await fetch(`/api/media/video/ai-shorts/${selectedShort.id}/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({ platforms: enabledPlatforms, caption, hashtags, scheduledFor }),
      });
      const body = (await res.json()) as {
        error?: string;
        message?: string;
        dispatched?: unknown[];
        skipped?: Array<{ platform: string; reason: string }>;
      };
      if (!res.ok) {
        setError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Dispatch failed." }));
        return;
      }
      // NOTE: keep enabledPlatforms intact — clearing them here made every
      // second dispatch send `platforms: []` ("Nothing to dispatch").
      const dispatchedCount = body.dispatched?.length ?? 0;
      const skippedCount = body.skipped?.length ?? 0;
      setDispatchNote(
        `${dispatchedCount > 0 ? `${dispatchedCount} slot(s) dispatched · ` : ""}${skippedCount > 0 ? `${skippedCount} skipped (${body.skipped?.map((s) => s.platform).join(", ")})` : "all channels dispatched"}`,
      );
      void loadShorts();
      router.push("/calendar");
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Dispatch failed — try again." }));
    } finally {
      setDispatching(false);
    }
  };

  // Export the burned 9:16 render as a named MP4 attachment. The server stays
  // org-scoped (header required), so we fetch with the org header and hand the
  // blob to the browser as a download.
  const download = async () => {
    if (!selectedShort || downloading) return;
    setDownloading(true);
    setError(null);
    try {
      const res = await fetch(`/api/media/video/ai-shorts/${selectedShort.id}/download`, {
        headers: { "x-organization-id": getOrgId() },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
        setError(toErrorDescription({ status: res.status, error: body?.error ?? `HTTP ${res.status}`, message: body?.message ?? "Export failed." }));
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `reels-${selectedShort.id.slice(0, 8)}.mp4`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Export failed — try again." }));
    } finally {
      setDownloading(false);
    }
  };

  // Delete a reel: the shared DELETE /api/media/video/:id route removes the
  // row + file (org-scoped); scheduled slots referencing it are nulled by the
  // DB relation (onDelete: SetNull), so the calendar survives.
  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    const id = deleteTarget.id;
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/media/video/${id}`, {
        method: "DELETE",
        headers: { "x-organization-id": getOrgId() },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
        setError(toErrorDescription({ status: res.status, error: body?.error ?? `HTTP ${res.status}`, message: body?.message ?? "Could not delete this reel." }));
        return;
      }
      setShorts((prev) => prev.filter((s) => s.id !== id));
      setSelectedShortId((current) => {
        if (current !== id) return current;
        const remaining = shorts.filter((s) => s.id !== id);
        return remaining[0]?.id ?? null;
      });
      setDeleteTarget(null);
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not delete this reel." }));
    } finally {
      setDeleting(false);
    }
  };

  // Editor save: trim and/or caption persist through the edit route, which
  // re-cuts the file and stores the new copy + duration in meta.
  const saveEdit = async () => {
    if (!selectedShort || savingEdit) return;
    const start = Number(trimStart);
    const end = trimEnd.trim() === "" ? null : Number(trimEnd);
    if (!Number.isFinite(start) || start < 0 || (end !== null && (!Number.isFinite(end) || end <= start))) {
      setError(describeError("INVALID_TRIM", "Trim range is invalid — end must be after start (seconds)."));
      return;
    }
    setSavingEdit(true);
    setError(null);
    try {
      const res = await fetch(`/api/media/video/ai-shorts/${selectedShort.id}/edit`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({
          trimStartSeconds: start,
          ...(end !== null ? { trimEndSeconds: end } : {}),
          caption: editCaption,
          hashtags,
        }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
      if (!res.ok) {
        setError(toErrorDescription({ status: res.status, error: body?.error ?? `HTTP ${res.status}`, message: body?.message ?? "Could not save the edit." }));
        return;
      }
      setEditorOpen(false);
      setMediaVersion((v) => v + 1);
      await loadShorts();
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not save the edit." }));
    } finally {
      setSavingEdit(false);
    }
  };

  const openEditor = () => {
    if (!selectedShort) return;
    setTrimStart("0");
    setTrimEnd("");
    setEditCaption(caption);
    setEditorOpen(true);
  };

  // The editor renders at the bottom of the page, below the fold — scroll it
  // into view so the click visibly does something (previously users reported
  // "edit does nothing" because nothing moved in the viewport).
  useEffect(() => {
    if (editorOpen) {
      const t = window.setTimeout(() => {
        editorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 50);
      return () => window.clearTimeout(t);
    }
  }, [editorOpen]);

  const previewUrl = selectedShort?.url ?? null;
  const previewReady = Boolean(selectedShort?.url);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Reels / Shorts — AI Generator"
        description="Describe the reel in words — no footage needed. Real AI generation via the short-video-maker MCP server, with a Pexels + Gemini fallback." data-tour="media-video-reels-reels-shorts-ai-generator"
      />

      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-primary">
          <Bolt className="h-3.5 w-3.5" /> MCP · Pexels · Gemini chain
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-1 text-[11px] font-semibold text-emerald-500">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Real renders, no mocks
        </span>
        <span className="flex-1" />
        <Button variant="outline" size="sm" onClick={() => void loadShorts()} title="Refresh gallery">
          <RefreshCw /> Refresh
        </Button>
      </div>

      <Card>
        <CardContent className="flex flex-col gap-3 p-4">
          <div className="flex flex-col gap-2 md:flex-row">
            <Textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={2}
              placeholder="Describe the viral reel — e.g. Barista pouring latte art in slow motion, morning café light, text overlay about fresh roast… (min 10 chars)"
              aria-label="Reel prompt"
              className="flex-1"
            />
            <div className="flex flex-col gap-2 md:w-72">
              <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                Length
                <Select value={String(duration)} onChange={(e) => setDuration(Number(e.target.value))} className="w-24" aria-label="Duration">
                  {[10, 15, 30, 45, 60, 90, 120, 180, 300].map((d) => (
                    <option key={d} value={d}>{d >= 60 ? `${d / 60}m` : `${d}s`}</option>
                  ))}
                </Select>
              </label>
              <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                Engine
                <Select value={renderEngine} onChange={(e) => setRenderEngine(e.target.value as "auto" | "agnes")} className="w-40" aria-label="Render engine">
                  <option value="auto">Auto (studio chain)</option>
                  <option value="agnes">AI Diffusion (Agnes)</option>
                </Select>
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-white/[0.03] p-2 text-xs">
                <span className="font-medium">AI voiceover</span>
                <input type="checkbox" checked={voiceover} onChange={(e) => setVoiceover(e.target.checked)} className="h-4 w-4 accent-primary" aria-label="AI voiceover" />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-white/[0.03] p-2 text-xs">
                <span className="font-medium">Word captions</span>
                <input type="checkbox" checked={captions} onChange={(e) => setCaptions(e.target.checked)} className="h-4 w-4 accent-primary" aria-label="Burned word captions" />
              </label>
              <Button onClick={() => void generate()} disabled={generating || prompt.trim().length < 10}>
                {generating ? <><Loader2 className="animate-spin" /> Rendering…</> : <><Wand2 /> Generate reel</>}
              </Button>
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Engine chain: short-video-maker MCP server (:3123) → local viral engine (multi-scene Pexels montage + AI voiceover + TikTok captions) → Pexels + Gemini fallback, or AI Diffusion (Agnes) render for
            generated footage. Lengths over ~1 min render scene-by-scene and take several minutes.
            The AI writes the voiceover script first and the caption follows it. Voiceover and captions are separate — both on by default.
            Voiceover off = silent montage (no burned words); captions off = voice with no burned text. Cutting reels from your own video lives under{" "}
            <Link href="/media/video/repurpose" className="text-primary hover:underline">Repurpose → Video to Reels</Link>.
          </p>
          {error && <ErrorNotice error={error} />}
          {notice && (
            <p className="rounded-lg bg-amber-500/10 p-2 text-[11px] text-amber-500">
              {notice}
            </p>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        {/* LEFT: gallery — wide so cards reach across */}
        <div className="flex flex-col gap-3 lg:col-span-5">
          <Card>
            <CardContent className="flex items-center justify-between p-4">
              <div>
                <p className="text-sm font-semibold">Generated Reels</p>
                <p className="text-xs text-muted-foreground">MCP / Pexels + Gemini renders</p>
              </div>
              <span className="rounded bg-primary/10 px-2 py-1 text-[11px] font-semibold text-primary">
                {shorts.length} Reels
              </span>
            </CardContent>
          </Card>
          <div className="flex max-h-[560px] flex-col gap-2 overflow-y-auto pr-0.5">
            {shorts.map((short, i) => {
              const active = (selectedShort?.id ?? shorts[0]?.id) === short.id;
              return (
                <button
                  key={short.id}
                  type="button"
                  onClick={() => setSelectedShortId(short.id)}
                  className={`rounded-xl border p-3 text-left transition-colors ${active ? "border-primary/60 bg-primary/[0.06]" : "border-border bg-card hover:border-border-strong"}`}
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-muted-foreground">
                      #{String(i + 1).padStart(2, "0")} · {short.meta?.source ? (ENGINE_LABEL[short.meta.source] ?? short.meta.source) : short.status.toLowerCase()}
                      {short.meta?.source === "viral" && short.meta?.voiceLang ? ` · ${short.meta.voiceLang}` : ""}
                      {short.meta?.source === "pexels" && short.meta?.voiceover === false ? " · silent" : ""}
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="text-[11px] text-muted-foreground">
                        {new Date(short.createdAt).toLocaleDateString()}
                      </span>
                      <span
                        role="button"
                        tabIndex={0}
                        aria-label={`Delete reel ${short.prompt ?? short.id.slice(0, 8)}`}
                        title="Delete reel"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteTarget(short);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            e.stopPropagation();
                            setDeleteTarget(short);
                          }
                        }}
                        className="rounded p-1 text-muted-foreground transition-colors hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </span>
                    </span>
                  </div>
                  <p className="line-clamp-2 text-sm font-semibold leading-snug">{short.prompt ?? short.id.slice(0, 8)}</p>
                  {short.meta?.caption && (
                    <p className="mt-1 line-clamp-2 rounded-lg bg-white/[0.04] p-2 text-xs italic text-muted-foreground">
                      “{short.meta.caption}”
                    </p>
                  )}
                  <div className="mt-2 flex items-center justify-between">
                    <span className="text-[11px] text-muted-foreground">
                      {short.status === "COMPLETED" && short.url ? "Render ready" : short.error ?? `${short.status.toLowerCase()}…`}
                    </span>
                    {active ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-[11px] font-semibold text-primary-foreground">
                        <Check className="h-3 w-3" /> Selected
                      </span>
                    ) : (
                      <span className="rounded-md bg-white/[0.06] px-2 py-1 text-[11px] text-muted-foreground">Preview</span>
                    )}
                  </div>
                </button>
              );
            })}
            {shorts.length === 0 && (
              <Card>
                <CardContent className="p-4 text-xs text-muted-foreground">
                  No reels yet — describe one above and generate. Needs the MCP server on :3123 or PEXELS_API_KEY (+ GEMINI_API_KEY for AI captions).
                </CardContent>
              </Card>
            )}
          </div>
        </div>

        {/* CENTER: preview in an iPhone frame */}
        <div className="flex flex-col items-center gap-3 lg:col-span-4">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
            Reel preview{engine ? ` · ${ENGINE_LABEL[engine] ?? engine}` : ""}
          </p>
          <div className="relative w-full max-w-[300px]">
            {/* side buttons */}
            <div aria-hidden="true" className="absolute -left-[2px] top-24 h-8 w-[3px] rounded-l-md bg-neutral-600" />
            <div aria-hidden="true" className="absolute -left-[2px] top-36 h-12 w-[3px] rounded-l-md bg-neutral-600" />
            <div aria-hidden="true" className="absolute -left-[2px] top-52 h-12 w-[3px] rounded-l-md bg-neutral-600" />
            <div aria-hidden="true" className="absolute -right-[2px] top-32 h-16 w-[3px] rounded-r-md bg-neutral-600" />
            {/* titanium frame */}
            <div className="rounded-[52px] border border-neutral-600 bg-gradient-to-b from-neutral-700 via-neutral-900 to-neutral-700 p-[10px] shadow-2xl">
              <div className="relative overflow-hidden rounded-[42px] bg-black">
                {/* status bar */}
                <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between px-7 pt-3.5 text-[11px] font-semibold text-white">
                  <span>9:41</span>
                  <span className="flex items-center gap-1">
                    <Signal className="h-3 w-3" />
                    <Wifi className="h-3 w-3" />
                    <BatteryFull className="h-3.5 w-3.5" />
                  </span>
                </div>
                {/* dynamic island */}
                <div aria-hidden="true" className="absolute left-1/2 top-2.5 z-20 h-[22px] w-24 -translate-x-1/2 rounded-full bg-black ring-1 ring-neutral-800" />
                {/* screen */}
                <div className="relative aspect-[9/16] w-full bg-neutral-900">
                  {previewReady && previewUrl ? (
                    <video
                      key={`${previewUrl}?v=${mediaVersion}`}
                      controls
                      src={`${previewUrl}${previewUrl.includes("?") ? "&" : "?"}v=${mediaVersion}`}
                      onPlay={(e) => {
                        const mine = e.currentTarget;
                        document.querySelectorAll("video").forEach((v) => {
                          if (v !== mine && !v.paused) v.pause();
                        });
                      }}
                      className="absolute inset-0 h-full w-full object-cover"
                    />
                  ) : (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
                      {generating ? (
                        <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
                      ) : (
                        <Clapperboard className="h-6 w-6 text-muted-foreground" />
                      )}
                      <p className="text-xs text-white/70">
                        {selectedShort ? `${selectedShort.status.toLowerCase()} — rendering…` : "Generate a reel to preview it here."}
                      </p>
                    </div>
                  )}
                </div>
                {/* home indicator */}
                <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-1.5 z-20 flex justify-center">
                  <div className="h-1 w-24 rounded-full bg-white/80" />
                </div>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <span>{duration >= 60 ? `${duration / 60}m` : `${duration}s`} · 9:16</span>
            <span className="inline-flex items-center gap-1 rounded bg-white/10 px-1.5 py-0.5">AI Auto-Crop 9:16</span>
          </div>

          <Card className="w-full">
            <CardContent className="flex flex-col gap-2 p-4">
              <p className="flex items-center gap-1.5 text-sm font-semibold">
                <ShieldCheck className="h-4 w-4 text-emerald-500" /> Safe-Zone Guaranteed
              </p>
              <p className="text-xs text-muted-foreground">
                Renders are 9:16 with burned word captions and safe-area framing — subtitles clear IG/TikTok HUD.
                {selectedShort?.meta?.videographer ? ` Footage: ${selectedShort.meta.videographer} via Pexels.` : ""}
              </p>
            </CardContent>
          </Card>
        </div>

        {/* RIGHT: destinations + caption + dispatch */}
        <div className="flex flex-col gap-3 lg:col-span-3">
          <Card>
            <CardContent className="flex flex-col gap-2 p-4">
              <p className="text-sm font-semibold">Destination Channels</p>
              <p className="text-xs text-muted-foreground">Auto-optimizes aspect ratio + metadata per network.</p>
              {["TikTok", "Instagram", "YouTube", "Facebook"].map((platform) => {
                const linked = accounts.filter((a) => a.platform.toLowerCase().includes(platform.toLowerCase().slice(0, 4)));
                const checked = enabledPlatforms.includes(platform);
                return (
                  <label key={platform} className="flex cursor-pointer items-center justify-between rounded-lg bg-white/[0.03] p-2.5 hover:bg-white/[0.05]">
                    <span className="text-xs">
                      <span className="block font-semibold">{platform}{platform === "Instagram" ? " Reels" : platform === "YouTube" ? " Shorts" : ""}</span>
                      <span className="block text-muted-foreground">
                        {linked[0]?.username ? `@${linked[0].username.replace(/^@+/, "")}` : "Not connected"}
                      </span>
                    </span>
                    <input type="checkbox" checked={checked} disabled={linked.length === 0} onChange={() => togglePlatform(platform)} className="h-4 w-4 accent-primary" aria-label={platform} />
                  </label>
                );
              })}
              {accounts.length === 0 && (
                <Link href="/social-accounts" className="text-xs text-primary hover:underline">
                  Connect accounts in Social Accounts →
                </Link>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex flex-col gap-2 p-4">
              <div className="flex items-center justify-between">
                <p className="flex items-center gap-1.5 text-sm font-semibold">
                  <Sparkles className="h-4 w-4 text-primary" /> AI Smart Caption
                </p>
                {engine && (
                  <span className="rounded bg-primary/10 px-2 py-0.5 text-[11px] text-primary">{ENGINE_LABEL[engine] ?? engine}</span>
                )}
              </div>
              <Textarea
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                rows={6}
                aria-label="Post caption (editable)"
                placeholder="Write or edit the post caption — this travels with the reel to TikTok / Reels / Shorts."
              />
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>{caption.length} / 2,200 characters</span>
                <span className="inline-flex items-center gap-0.5 text-emerald-500"><BadgeCheck className="h-3 w-3" /> Editable</span>
              </div>
              <div className="flex flex-wrap gap-1">
                {hashtags.map((t) => (
                  <span key={t} className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] text-muted-foreground">#{t}</span>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex flex-col gap-2 p-4">
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                Schedule for (lands in the Campaign Calendar)
                <input
                  type="datetime-local"
                  value={scheduleFor}
                  onChange={(e) => setScheduleFor(e.target.value)}
                  aria-label="Schedule date and time"
                  className="h-10 rounded-lg border border-border bg-white/[0.03] px-3 text-sm text-foreground"
                />
              </label>
              {accounts.length > 0 ? (
                <Button onClick={() => void dispatch()} disabled={dispatching || !previewReady}>
                  {dispatching ? <><Loader2 className="animate-spin" /> Dispatching…</> : <><Send /> Direct Dispatch</>}
                </Button>
              ) : (
                <Link href="/social-accounts" className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-primary text-sm font-semibold text-primary-foreground hover:brightness-110">
                  <Send /> Connect channels to dispatch
                </Link>
              )}
              {dispatchNote && (
                <p className="flex items-center gap-2 rounded-lg bg-emerald-500/10 p-2 text-[11px] text-emerald-500">
                  <BadgeCheck className="h-4 w-4" /> {dispatchNote}
                </p>
              )}
              <Link href="/calendar" className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-border text-sm font-medium hover:bg-white/[0.04]">
                <CalendarPlus className="h-4 w-4" /> View in Campaign Calendar
              </Link>
              <p className="text-[11px] text-muted-foreground">
                Dispatch creates a SCHEDULED slot at the time above — find it in the Campaign Calendar. The
                editorial Content Calendar is a separate AI plan, not where reels land.
              </p>
              {previewReady && previewUrl ? (
                <Button variant="outline" onClick={() => void download()} disabled={downloading}>
                  {downloading ? <><Loader2 className="animate-spin" /> Preparing…</> : <><Download className="h-4 w-4" /> Export Burned 9:16 MP4 (1080x1920)</>}
                </Button>
              ) : (
                <Button variant="outline" disabled title="Render first">
                  <Download /> Export Burned 9:16 MP4 — render first
                </Button>
              )}
              <Button variant="outline" onClick={openEditor} disabled={!previewReady}>
                <Scissors className="h-4 w-4" /> Edit reel — trim + captions
              </Button>
              <p className="mt-1 flex items-center gap-2 rounded-lg bg-emerald-500/10 p-2 text-[11px] text-emerald-500">
                <ShieldCheck className="h-4 w-4" /> Safe-Zone Guaranteed — subtitles clear IG/TikTok HUD.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
      {editorOpen && selectedShort && previewUrl && (
        <div ref={editorRef} className="scroll-mt-24">
          <RemotionPreviewToggle
            previewUrl={previewUrl}
            mediaVersion={mediaVersion}
            durationSeconds={
              typeof selectedShort.meta?.durationSeconds === "number"
                ? selectedShort.meta.durationSeconds
                : 30
            }
            trimStart={trimStart}
            trimEnd={trimEnd}
            editCaption={editCaption}
          />
          <ReelEditorEngine
            reelId={selectedShort.id}
            previewUrl={previewUrl}
            mediaVersion={mediaVersion}
            trimStart={trimStart}
            trimEnd={trimEnd}
            onTrimStartChange={setTrimStart}
            onTrimEndChange={setTrimEnd}
            editCaption={editCaption}
            onCaptionChange={setEditCaption}
            generatedCaption={selectedShort.meta?.caption ?? selectedShort.prompt ?? ""}
            saving={savingEdit}
            onCancel={() => setEditorOpen(false)}
            onApply={() => void saveEdit()}
            onChanged={() => {
              setMediaVersion((v) => v + 1);
              void loadShorts();
            }}
          />
        </div>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this reel?"
        description={`"${(deleteTarget?.prompt ?? "This reel").slice(0, 120)}" will be removed along with its file. Calendar slots already made from it keep their slot but lose the video. This can't be undone.`}
        confirmLabel={deleting ? "Deleting…" : "Delete"}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </div>
  );
}

// ─── Remotion preview (Player) above the trim controls ───────────────────────
// Builds the SAME props object the server renders from the live trim/caption
// state, so the preview is the render. Collapsible; the trim + caption
// controls below keep working with either engine.
function RemotionPreviewToggle({
  previewUrl,
  mediaVersion,
  durationSeconds,
  trimStart,
  trimEnd,
  editCaption,
}: {
  previewUrl: string;
  mediaVersion: number;
  durationSeconds: number;
  trimStart: string;
  trimEnd: string;
  editCaption: string;
}) {
  const [open, setOpen] = usePersistentState("reels-studio:remotion-preview", true);
  const inputProps = useMemo(() => {
    const fps = 30;
    const srcDurationFrames = Math.max(
      15,
      Math.round((Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 30) * fps),
    );
    const start = Number(trimStart);
    const startSec = Number.isFinite(start) && start >= 0 ? start : 0;
    const endParsed = trimEnd.trim() === "" ? NaN : Number(trimEnd);
    const endSec =
      Number.isFinite(endParsed) && endParsed > 0
        ? Math.min(endParsed, srcDurationFrames / fps)
        : srcDurationFrames / fps;
    const fromFrame = Math.max(0, Math.round(startSec * fps));
    const durationFrames = Math.max(15, Math.round(endSec * fps) - fromFrame);
    const text = editCaption.trim().slice(0, 140);
    return {
      src: `${previewUrl}${previewUrl.includes("?") ? "&" : "?"}v=${mediaVersion}`,
      srcDurationFrames,
      segments: [{ fromFrame, durationFrames }],
      inserts: [] as { src: string; atFrame: number; durationFrames: number; kind: "video" | "still" }[],
      captions: text ? [{ startFrame: 0, endFrame: durationFrames, text }] : [],
      captionStyle: {
        fontFamily: "Inter",
        fill: "#ffffff",
        highlight: "#ffd54a",
        stroke: 3,
        animation: "word-pop",
        position: "lower-third",
      } as const,
      volume: 1,
    };
  }, [previewUrl, mediaVersion, durationSeconds, trimStart, trimEnd, editCaption]);

  return (
    <Card className="mb-3 border-primary/30">
      <CardContent className="flex flex-col items-center gap-2 p-4">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          className="text-xs font-semibold text-primary hover:underline"
          aria-expanded={open}
        >
          {open ? "Hide Remotion preview ▾" : "Show Remotion preview (what you see is the render) ▸"}
        </button>
        {open && <RemotionPreviewLoader inputProps={inputProps} />}
      </CardContent>
    </Card>
  );
}
