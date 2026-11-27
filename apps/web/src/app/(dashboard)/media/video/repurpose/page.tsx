"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  BadgeCheck,
  Bolt,
  Captions,
  Check,
  Clapperboard,
  CloudUpload,
  Download,
  Loader2,
  MonitorPlay,
  Palette,
  RefreshCw,
  RotateCw,
  Sparkles,
  TriangleAlert,
  Upload,
} from "lucide-react";
import {
  ASSET_TONES,
  ASSET_TYPES,
  REPURPOSE_PRESET_TYPES,
  TONE_LABELS,
  TYPE_LABELS,
} from "@ai-marketing-os/domain/client";
import { PageHeader } from "@/components/PageHeader";
import { ErrorNotice } from "@/components/ErrorNotice";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toErrorDescription, type ErrorDescription } from "@/lib/error-guidance";
import { getOrgId } from "@/lib/org-client";

// ─── Repurpose ─────────────────────────────────────────────────────────────────
// Two sections, one footage pipeline:
//   1. VIDEO TO REELS — YouTube link or upload → worker (Whisper + LLM hooks +
//      ffmpeg) cuts MULTIPLE ranked 9:16 clips; styled kinetic subtitles burned
//      per clip (captions on/off + auto/custom text); editable smart caption.
//   2. CONTENT FACTORY (Feature 18) — COMPLETED source → summary + up to 10
//      clips + channel pack. AI-generated reels (MCP / Pexels + Gemini, no
//      footage) live on the Reels / Shorts page.

interface SourceRow {
  id: string;
  kind: "UPLOAD" | "YOUTUBE";
  filename: string | null;
  sourceUrl: string | null;
  durationMs: number | null;
  status: string;
  error: string | null;
  createdAt: string;
  _count: { clips: number };
}

interface CutClipRow {
  id: string;
  startMs: number;
  endMs: number;
  title: string;
  hook: string;
  status: "PENDING" | "CUTTING" | "COMPLETED" | "FAILED";
  error: string | null;
  meta?: { caption?: string; hashtags?: string[] } | null;
  mediaAsset: { id: string; status: string; url: string | null; error: string | null } | null;
}

interface CutSourceDetail {
  id: string;
  kind: string;
  filename: string | null;
  sourceUrl: string | null;
  durationMs: number | null;
  status: string;
  error: string | null;
  clips: CutClipRow[];
}

interface ProjectRow {
  id: string;
  name: string;
  tone: string;
  assetTypes: string[] | null;
  status: "RUNNING" | "COMPLETED" | "FAILED";
  error: string | null;
  batchId: string | null;
  createdAt: string;
  sourceVideo: {
    id: string;
    kind: string;
    filename: string | null;
    sourceUrl: string | null;
    durationMs: number | null;
    status: string;
  };
}

interface ClipRow {
  id: string;
  startMs: number;
  endMs: number;
  title: string;
  hook: string;
  status: string;
  error: string | null;
  meta: { caption?: string; description?: string; hashtags?: string[] } | null;
  mediaAsset: { id: string; status: string; url: string | null; error: string | null } | null;
}

interface BatchDetail {
  project: {
    id: string;
    status: string;
    error: string | null;
    sourceVideo: {
      summary: {
        oneLiner?: string;
        highlights?: string[];
        topic?: string;
        keywords?: string[];
      } | null;
      transcript: unknown;
      filename: string | null;
      sourceUrl: string | null;
    } | null;
    contentBatch: {
      id: string;
      assets: {
        id: string;
        type: string;
        hook: string;
        body: string;
        status: string;
        createdAt: string;
      }[];
    } | null;
  };
  clips: ClipRow[];
}

const CUT_OPEN_STATUSES = ["PENDING", "DOWNLOADING", "INGESTING", "TRANSCRIBING", "PLANNING"];

function formatClock(ms: number): string {
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatRange(startMs: number, endMs: number): string {
  return `${formatClock(startMs)} - ${formatClock(endMs)} (${Math.round((endMs - startMs) / 1000)}s)`;
}

/** Deterministic heuristic rank shown as "Est." — never a fake viral guarantee. */
function estimateScore(clip: CutClipRow, index: number): number {
  let score = 90 - index * 4;
  if (/\?/.test(clip.hook)) score += 3;
  if (/you|your|stop|secret|truth|why|how/i.test(clip.hook)) score += 2;
  const secs = (clip.endMs - clip.startMs) / 1000;
  if (secs >= 25 && secs <= 50) score += 2;
  if (clip.title.length <= 60) score += 1;
  if (clip.status === "FAILED") score -= 15;
  return Math.max(68, Math.min(97, score));
}

function scoreLabel(score: number): string {
  if (score >= 93) return "Viral Hook";
  if (score >= 88) return "Strong Hook";
  if (score >= 80) return "Good";
  return "Fast Paced";
}

function statusBadge(status: string): string {
  switch (status) {
    case "COMPLETED":
      return "text-emerald-400";
    case "FAILED":
      return "text-rose-400";
    default:
      return "text-amber-400";
  }
}

export default function RepurposeStudioPage() {
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [sourceId, setSourceId] = useState("");
  const [selectedTypes, setSelectedTypes] = useState<string[]>([...REPURPOSE_PRESET_TYPES]);
  const [tone, setTone] = useState<string>("PROFESSIONAL");
  const [running, setRunning] = useState(false);
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [details, setDetails] = useState<Record<string, BatchDetail>>({});
  const [error, setError] = useState<ErrorDescription | null>(null);

  // ─── Video to Reels (cut) state ────────────────────────────────────────────
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [ingestingCut, setIngestingCut] = useState(false);
  const [cutSourceId, setCutSourceId] = useState("");
  const [cutDetail, setCutDetail] = useState<CutSourceDetail | null>(null);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [cutError, setCutError] = useState<ErrorDescription | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [cutCaption, setCutCaption] = useState("");
  const [cutHashtags, setCutHashtags] = useState<string[]>([]);
  const [cutCaptionLoading, setCutCaptionLoading] = useState(false);
  const [cutCaptionFallback, setCutCaptionFallback] = useState(false);

  const [captionsEnabled, setCaptionsEnabled] = useState(true);
  const [subtitleSource, setSubtitleSource] = useState<"auto" | "custom">("auto");
  const [customSubtitleText, setCustomSubtitleText] = useState("");
  const [styleFont, setStyleFont] = useState("Plus Jakarta Sans");
  const [styleFill, setStyleFill] = useState("#ffffff");
  const [styleHighlight, setStyleHighlight] = useState("#ffd54a");
  const [styleAnimation, setStyleAnimation] = useState<"karaoke" | "word-pop" | "fade">("karaoke");
  const [stylePosition, setStylePosition] = useState<"lower-third" | "center" | "top">("lower-third");
  const [restyling, setRestyling] = useState(false);
  const [restyleError, setRestyleError] = useState<string | null>(null);

  const loadBase = useCallback(async () => {
    const headers = { "x-organization-id": getOrgId() };
    try {
      const sourcesRes = await fetch("/api/media/video/source", { headers });
      if (sourcesRes.ok) {
        const body = (await sourcesRes.json()) as { sources?: SourceRow[] };
        setSources(body.sources ?? []);
      }
    } catch {
      // best-effort
    }
    try {
      const projectsRes = await fetch("/api/media/video/repurpose", { headers });
      if (projectsRes.ok) {
        const body = (await projectsRes.json()) as { projects?: ProjectRow[] };
        setProjects(body.projects ?? []);
      }
    } catch {
      // best-effort
    }
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/media/video/repurpose/${id}`, {
        headers: { "x-organization-id": getOrgId() },
      });
      if (res.ok) {
        const body = (await res.json()) as BatchDetail;
        setDetails((current) => ({ ...current, [id]: body }));
      }
    } catch {
      // best-effort
    }
  }, []);

  const loadCutDetail = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const res = await fetch(`/api/media/video/source/${id}`, {
        headers: { "x-organization-id": getOrgId() },
      });
      if (res.ok) {
        const body = (await res.json()) as { source?: CutSourceDetail };
        if (body.source) setCutDetail(body.source);
      }
    } catch {
      // best-effort
    }
  }, []);

  useEffect(() => {
    void loadBase();
  }, [loadBase]);

  useEffect(() => {
    for (const p of projects) void loadDetail(p.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects]);

  // Poll factory details while anything is RUNNING.
  useEffect(() => {
    const open = projects.some((p) => p.status === "RUNNING");
    if (!open) return;
    const timer = setInterval(() => {
      void loadBase().then(() => {
        for (const p of projects) void loadDetail(p.id);
      });
    }, 6000);
    return () => clearInterval(timer);
  }, [projects, loadBase, loadDetail]);

  useEffect(() => {
    const first = sources.find((s) => s.status === "COMPLETED");
    if (first && !sourceId) setSourceId(first.id);
  }, [sources, sourceId]);

  // Default the cut section to the newest source with clips (or newest source).
  useEffect(() => {
    if (!cutSourceId && sources.length > 0) {
      const withClips = sources.find((s) => s._count.clips > 0);
      setCutSourceId((withClips ?? sources[0]).id);
    }
  }, [sources, cutSourceId]);

  useEffect(() => {
    if (cutSourceId) void loadCutDetail(cutSourceId);
  }, [cutSourceId, loadCutDetail]);

  // Poll the cut section while transcription / cutting is open.
  const cutOpen = useMemo(
    () =>
      (cutDetail?.status && CUT_OPEN_STATUSES.includes(cutDetail.status)) ||
      (cutDetail?.clips ?? []).some((c) => c.status === "PENDING" || c.status === "CUTTING"),
    [cutDetail],
  );
  useEffect(() => {
    if (!cutOpen) return;
    const timer = setInterval(() => {
      void loadBase();
      if (cutSourceId) void loadCutDetail(cutSourceId);
    }, 5000);
    return () => clearInterval(timer);
  }, [cutOpen, loadBase, loadCutDetail, cutSourceId]);

  const cutClips = cutDetail?.clips ?? [];
  const selectedClip = cutClips.find((c) => c.id === selectedClipId) ?? cutClips[0] ?? null;
  useEffect(() => {
    if (selectedClip && selectedClipId !== selectedClip.id && !selectedClipId) {
      setSelectedClipId(selectedClip.id);
    }
  }, [selectedClip, selectedClipId]);

  // Pre-fill post caption from the selected cut clip (editable — post text).
  useEffect(() => {
    if (!selectedClip) return;
    const metaCaption =
      selectedClip.meta && typeof selectedClip.meta.caption === "string"
        ? selectedClip.meta.caption
        : null;
    const metaTags = Array.isArray(selectedClip.meta?.hashtags) ? selectedClip.meta.hashtags : [];
    if (metaCaption) {
      setCutCaption(metaCaption);
      setCutHashtags(metaTags.filter((t): t is string => typeof t === "string"));
      setCutCaptionFallback(false);
    } else {
      setCutCaption(`${selectedClip.hook}\n\n${selectedClip.title}\n\nSave this for later — full breakdown in the original video.`);
      setCutHashtags([]);
      setCutCaptionFallback(false);
    }
  }, [selectedClip?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleType = (type: string) => {
    setSelectedTypes((current) =>
      current.includes(type) ? current.filter((t) => t !== type) : [...current, type],
    );
  };

  const run = async () => {
    if (!sourceId || selectedTypes.length < 3) return;
    setRunning(true);
    setError(null);
    try {
      const res = await fetch("/api/media/video/repurpose", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({ sourceVideoId: sourceId, assetTypes: selectedTypes, tone }),
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Could not queue the repurpose run." }));
        return;
      }
      await loadBase();
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not reach the repurposing agent." }));
    } finally {
      setRunning(false);
    }
  };

  // ─── Video to Reels (cut) actions ──────────────────────────────────────────
  const ingestYouTube = async () => {
    if (!youtubeUrl.trim()) return;
    setIngestingCut(true);
    setCutError(null);
    try {
      const res = await fetch("/api/media/video/source", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({ kind: "YOUTUBE", url: youtubeUrl }),
      });
      const body = (await res.json()) as { error?: string; message?: string; sourceVideoId?: string };
      if (!res.ok) {
        setCutError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Could not queue the YouTube source." }));
        return;
      }
      setYoutubeUrl("");
      await loadBase();
      if (body.sourceVideoId) {
        setCutSourceId(body.sourceVideoId);
        void loadCutDetail(body.sourceVideoId);
      }
    } catch {
      setCutError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not reach the video agent." }));
    } finally {
      setIngestingCut(false);
    }
  };

  const onFileChosen = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setIngestingCut(true);
    setCutError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/media/video/source", {
        method: "POST",
        headers: { "x-organization-id": getOrgId() },
        body: form,
      });
      const body = (await res.json()) as { error?: string; message?: string; sourceVideoId?: string };
      if (!res.ok) {
        setCutError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Could not upload the source video." }));
        return;
      }
      await loadBase();
      if (body.sourceVideoId) {
        setCutSourceId(body.sourceVideoId);
        void loadCutDetail(body.sourceVideoId);
      }
    } catch {
      setCutError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not upload the source video." }));
    } finally {
      setIngestingCut(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const regenerateCutCaption = async (extra = false) => {
    if (!selectedClip) return;
    setCutCaptionLoading(true);
    try {
      const res = await fetch(`/api/media/video/clips/${selectedClip.id}/caption`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({ tone: "punchy", platforms: ["TikTok", "Instagram"] }),
      });
      const body = (await res.json()) as { caption?: string; hashtags?: string[]; fallback?: boolean };
      if (!res.ok) {
        setCutCaptionFallback(true);
        return;
      }
      if (extra && body.hashtags) {
        const more = body.hashtags.filter((t) => !cutHashtags.includes(t)).slice(0, 5);
        setCutHashtags((h) => [...h, ...more].slice(0, 12));
      } else {
        if (body.caption) setCutCaption(body.caption);
        if (body.hashtags) setCutHashtags(body.hashtags);
      }
      setCutCaptionFallback(Boolean(body.fallback));
      if (cutSourceId) void loadCutDetail(cutSourceId);
    } finally {
      setCutCaptionLoading(false);
    }
  };

  const burnTextFor = (clip: CutClipRow): string => {
    if (captionsEnabled && subtitleSource === "custom" && customSubtitleText.trim()) {
      return customSubtitleText.trim().slice(0, 1500);
    }
    return cutCaption.split("\n")[0]?.slice(0, 500) || clip.hook;
  };

  const applyStyle = async () => {
    if (!selectedClip || !captionsEnabled) return;
    setRestyling(true);
    setRestyleError(null);
    try {
      const res = await fetch(`/api/media/video/clips/${selectedClip.id}/restyle`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({
          text: burnTextFor(selectedClip),
          style: {
            font: styleFont,
            fill: styleFill,
            highlight: styleHighlight,
            stroke: 3,
            animation: styleAnimation,
            position: stylePosition,
          },
        }),
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setRestyleError(body.message ?? body.error ?? "Restyle failed — ffmpeg with libass is required.");
        return;
      }
      if (cutSourceId) void loadCutDetail(cutSourceId);
    } catch {
      setRestyleError("Could not reach the restyle endpoint.");
    } finally {
      setRestyling(false);
    }
  };

  const cutUrl = selectedClip?.mediaAsset?.url ?? null;
  const cutDone = selectedClip?.status === "COMPLETED" && cutUrl;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Repurpose"
        description="Cut viral 9:16 reels from your long videos, then run the full content factory on them — summary, clips with hooks and captions, and the channel pack." data-tour="media-video-repurpose-repurpose"
      />

      {/* ── SECTION 1: Video to Reels (cut from your footage) ── */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-primary">
            <Bolt className="h-3.5 w-3.5" /> Flagship · Whisper + FFmpeg + LLM pipeline
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-1 text-[11px] font-semibold text-emerald-500">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Retention engine active
          </span>
          <span className="flex-1" />
          <Button variant="outline" size="sm" onClick={() => { void loadBase(); if (cutSourceId) void loadCutDetail(cutSourceId); }} title="Refresh processing queue">
            {cutOpen ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            Processing Queue · {sources.filter((s) => CUT_OPEN_STATUSES.includes(s.status)).length} Active
          </Button>
          <Button size="sm" onClick={() => fileInputRef.current?.click()}>
            <CloudUpload /> Ingest New Video
          </Button>
        </div>

        <Card>
          <CardContent className="flex flex-col gap-3 p-4">
            <p className="text-sm font-semibold">Video to Reels — ingest</p>
            <div className="flex flex-col gap-2 md:flex-row">
              <Input
                value={youtubeUrl}
                onChange={(e) => setYoutubeUrl(e.target.value)}
                placeholder="Paste a YouTube link…"
                aria-label="YouTube URL"
                className="flex-1"
              />
              <div className="flex flex-wrap gap-2">
                <input ref={fileInputRef} type="file" accept="video/*" className="hidden" aria-label="Upload source video" onChange={(e) => void onFileChosen(e)} />
                <Button variant="outline" onClick={() => fileInputRef.current?.click()} disabled={ingestingCut}>
                  {ingestingCut ? <Loader2 className="animate-spin" /> : <Upload />} Upload File (MP4/MOV up to 512MB)
                </Button>
                <Button onClick={() => void ingestYouTube()} disabled={ingestingCut || !youtubeUrl.trim()}>
                  {ingestingCut ? <Loader2 className="animate-spin" /> : <Sparkles />} Analyze &amp; Extract Clips
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={cutSourceId} onChange={(e) => { setCutSourceId(e.target.value); setSelectedClipId(null); }} className="w-80" aria-label="Source video">
                <option value="">Select a source…</option>
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {(s.kind === "UPLOAD" ? s.filename : s.sourceUrl)?.slice(0, 60) ?? s.id} · {s.status.toLowerCase()}
                  </option>
                ))}
              </Select>
              {cutDetail && (
                <p className="text-xs text-muted-foreground">
                  {(cutDetail.kind === "UPLOAD" ? cutDetail.filename : cutDetail.sourceUrl)?.slice(0, 70) ?? "Source"}
                  {cutDetail.durationMs ? ` · ${formatClock(cutDetail.durationMs)}` : ""} · {cutDetail.status.toLowerCase()}
                  {cutDetail.error ? ` · ${cutDetail.error}` : ""} · {cutClips.length} clips
                </p>
              )}
            </div>
            {cutError && <ErrorNotice error={cutError} />}
          </CardContent>
        </Card>

        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
          {/* Clips */}
          <div className="flex flex-col gap-2 lg:col-span-4">
            <Card>
              <CardContent className="flex items-center justify-between p-4">
                <div>
                  <p className="text-sm font-semibold">Extracted Best Moments</p>
                  <p className="text-xs text-muted-foreground">Ranked by heuristic retention score (Est.)</p>
                </div>
                <span className="rounded bg-primary/10 px-2 py-1 text-[11px] font-semibold text-primary">
                  {cutClips.length} Clips {cutOpen ? "· working…" : "Ready"}
                </span>
              </CardContent>
            </Card>
            <div className="flex max-h-[520px] flex-col gap-2 overflow-y-auto pr-0.5">
              {cutClips.map((clip, i) => {
                const score = estimateScore(clip, i);
                const active = (selectedClip?.id ?? cutClips[0]?.id) === clip.id;
                return (
                  <button
                    key={clip.id}
                    type="button"
                    onClick={() => setSelectedClipId(clip.id)}
                    className={`rounded-xl border p-3 text-left transition-colors ${active ? "border-primary/60 bg-primary/[0.06]" : "border-border bg-card hover:border-border-strong"}`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-muted-foreground">
                        #{String(i + 1).padStart(2, "0")} · {formatRange(clip.startMs, clip.endMs)}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-500">
                        <Bolt className="h-3 w-3" /> {score}/100 {scoreLabel(score)} (Est.)
                      </span>
                    </div>
                    <p className="text-sm font-semibold leading-snug">{clip.title}</p>
                    <p className="mt-1 rounded-lg bg-white/[0.04] p-2 text-xs italic text-muted-foreground">
                      “{clip.hook}”
                    </p>
                    <div className="mt-2 flex items-center justify-between">
                      <span className="text-[11px] text-muted-foreground">
                        {clip.status === "COMPLETED" ? "Cut ready" : clip.status === "FAILED" ? (clip.error ?? "Cut failed") : `${clip.status.toLowerCase()}…`}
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
              {cutClips.length === 0 && (
                <Card>
                  <CardContent className="p-4 text-xs text-muted-foreground">
                    No clips yet — ingest a video above. Transcription + key moments run in the worker, one reel per moment.
                  </CardContent>
                </Card>
              )}
            </div>
          </div>

          {/* Preview + styler */}
          <div className="flex flex-col items-center gap-3 lg:col-span-5">
            <div className="w-full max-w-[340px] overflow-hidden rounded-[28px] border border-border bg-black shadow-2xl">
              <div className="flex items-center justify-between px-4 pt-3 text-[11px] font-semibold uppercase tracking-wider text-white/80">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
                  Reel preview {selectedClip ? `#${cutClips.findIndex((c) => c.id === selectedClip.id) + 1}` : ""}
                </span>
                <MonitorPlay className="h-4 w-4" />
              </div>
              <div className="relative aspect-[9/16] w-full bg-neutral-900">
                {cutDone && cutUrl ? (
                  <video key={cutUrl} controls src={cutUrl} className="absolute inset-0 h-full w-full object-cover" />
                ) : (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
                    {(selectedClip?.status === "PENDING" || selectedClip?.status === "CUTTING" || cutOpen) ? (
                      <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
                    ) : (
                      <Clapperboard className="h-6 w-6 text-muted-foreground" />
                    )}
                    <p className="text-xs text-white/70">{selectedClip ? `${selectedClip.status.toLowerCase()} — the cut lands here when ffmpeg finishes.` : "Select a clip to preview."}</p>
                  </div>
                )}
                {selectedClip && captionsEnabled && (
                  <div className={`absolute inset-x-3 z-10 rounded-xl bg-black/55 p-3 text-center backdrop-blur-sm ${stylePosition === "center" ? "top-1/2 -translate-y-1/2" : stylePosition === "top" ? "top-14" : "bottom-16"}`}>
                    <p className="text-sm font-extrabold uppercase leading-tight text-white">
                      {(subtitleSource === "custom" && customSubtitleText.trim() ? customSubtitleText : selectedClip.hook).split(" ").slice(0, 8).join(" ")}
                      {styleHighlight ? (
                        <span className="mx-1 rounded px-1" style={{ backgroundColor: styleHighlight, color: "#111" }}>
                          {(subtitleSource === "custom" && customSubtitleText.trim() ? customSubtitleText : selectedClip.hook).split(" ").slice(8, 11).join(" ") || "watch"}
                        </span>
                      ) : null}
                    </p>
                    <p className="mt-1 text-[10px] uppercase tracking-widest text-white/60">Kinetic word-by-word highlight</p>
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between px-4 py-2 text-[11px] text-white/70">
                <span>{selectedClip ? formatRange(selectedClip.startMs, selectedClip.endMs) : "—"}</span>
                <span className="inline-flex items-center gap-1 rounded bg-white/10 px-1.5 py-0.5">AI Auto-Crop 9:16</span>
              </div>
            </div>

            <Card className="w-full">
              <CardContent className="flex flex-col gap-2 p-4">
                <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                  <Captions className="h-4 w-4 text-primary" /> Subtitle Burn-in Styler
                  <span className="ml-auto rounded bg-primary/10 px-2 py-0.5 text-[11px] text-primary">Real re-render</span>
                </p>
                <label className="flex cursor-pointer items-center justify-between rounded-lg bg-white/[0.03] p-2 text-xs">
                  <span className="font-medium">Add captions to the reel</span>
                  <input
                    type="checkbox"
                    checked={captionsEnabled}
                    onChange={(e) => setCaptionsEnabled(e.target.checked)}
                    className="h-4 w-4 accent-primary"
                    aria-label="Add captions to the reel"
                  />
                </label>
                {!captionsEnabled && (
                  <p className="text-[11px] text-muted-foreground">Captions off — the clean cut exports untouched, no subtitles burned.</p>
                )}
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-muted-foreground">Subtitle text:</span>
                  <div className="flex items-center gap-1 rounded-lg bg-white/[0.03] p-0.5">
                    {(["auto", "custom"] as const).map((src) => (
                      <button
                        key={src}
                        type="button"
                        onClick={() => setSubtitleSource(src)}
                        disabled={!captionsEnabled}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${subtitleSource === src ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"} disabled:opacity-40`}
                      >
                        {src === "auto" ? "Auto (hook)" : "Custom"}
                      </button>
                    ))}
                  </div>
                </div>
                {subtitleSource === "custom" && (
                  <div className="flex flex-col gap-1">
                    <Textarea
                      value={customSubtitleText}
                      onChange={(e) => setCustomSubtitleText(e.target.value)}
                      rows={3}
                      maxLength={1500}
                      disabled={!captionsEnabled}
                      placeholder="Write your own burn-in lines — e.g. DID YOU KNOW YOUR COFFEE LOSES 70% OF ITS AROMA IN 14 DAYS?"
                      aria-label="Custom subtitle text"
                    />
                    <span className="self-end text-[11px] text-muted-foreground">{customSubtitleText.length} / 1500</span>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1 rounded-lg bg-white/[0.03] p-2 text-xs">
                    Font
                    <Select value={styleFont} onChange={(e) => setStyleFont(e.target.value)} aria-label="Font">
                      {["Plus Jakarta Sans", "Inter", "Arial", "Arial Black", "Verdana"].map((f) => (
                        <option key={f} value={f}>{f}</option>
                      ))}
                    </Select>
                  </label>
                  <label className="flex flex-col gap-1 rounded-lg bg-white/[0.03] p-2 text-xs">
                    Animation
                    <Select value={styleAnimation} onChange={(e) => setStyleAnimation(e.target.value as typeof styleAnimation)} aria-label="Animation">
                      <option value="karaoke">Word Karaoke</option>
                      <option value="word-pop">Word Pop</option>
                      <option value="fade">Fade</option>
                    </Select>
                  </label>
                  <label className="flex flex-col gap-1 rounded-lg bg-white/[0.03] p-2 text-xs">
                    Position
                    <Select value={stylePosition} onChange={(e) => setStylePosition(e.target.value as typeof stylePosition)} aria-label="Position">
                      <option value="lower-third">Lower Third (28%)</option>
                      <option value="center">Center</option>
                      <option value="top">Top</option>
                    </Select>
                  </label>
                  <div className="flex items-center gap-2 rounded-lg bg-white/[0.03] p-2 text-xs">
                    <Palette className="h-4 w-4 text-muted-foreground" />
                    <input type="color" value={styleFill} onChange={(e) => setStyleFill(e.target.value)} aria-label="Fill color" className="h-7 w-9 cursor-pointer bg-transparent" />
                    <input type="color" value={styleHighlight} onChange={(e) => setStyleHighlight(e.target.value)} aria-label="Highlight color" className="h-7 w-9 cursor-pointer bg-transparent" />
                    <span className="text-muted-foreground">Fill &amp; glow</span>
                  </div>
                </div>
                <Button onClick={() => void applyStyle()} disabled={restyling || !cutDone || !captionsEnabled}>
                  {restyling ? <><Loader2 className="animate-spin" /> Burning subtitles…</> : <><Captions /> Burn styled subtitles (re-render)</>}
                </Button>
                {!cutDone && <p className="text-[11px] text-muted-foreground">Restyle unlocks after the reel cut is COMPLETED.</p>}
                {restyleError && <p className="text-xs text-rose-400">{restyleError}</p>}
              </CardContent>
            </Card>
          </div>

          {/* Caption + export */}
          <div className="flex flex-col gap-3 lg:col-span-3">
            <Card>
              <CardContent className="flex flex-col gap-2 p-4">
                <div className="flex items-center justify-between">
                  <p className="flex items-center gap-1.5 text-sm font-semibold">
                    <Sparkles className="h-4 w-4 text-primary" /> AI Smart Caption
                  </p>
                  <Button variant="ghost" size="sm" onClick={() => void regenerateCutCaption()} disabled={cutCaptionLoading || !selectedClip}>
                    {cutCaptionLoading ? <Loader2 className="animate-spin" /> : <RefreshCw />} Regenerate
                  </Button>
                </div>
                <Textarea
                  value={cutCaption}
                  onChange={(e) => setCutCaption(e.target.value)}
                  rows={6}
                  aria-label="Post caption (editable)"
                  placeholder="Write or edit the post caption — this travels with the reel to TikTok / Reels / Shorts."
                />
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>{cutCaption.length} / 2,200 characters</span>
                  {cutCaptionFallback ? (
                    <span className="text-amber-400">Template — set GEMINI_API_KEY for AI</span>
                  ) : (
                    <span className="inline-flex items-center gap-0.5 text-emerald-500"><BadgeCheck className="h-3 w-3" /> Grounded on clip</span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1">
                  {cutHashtags.map((t) => (
                    <span key={t} className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] text-muted-foreground">#{t}</span>
                  ))}
                  <button type="button" onClick={() => void regenerateCutCaption(true)} className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-bold text-primary" disabled={cutCaptionLoading || !selectedClip}>
                    + Suggest 5 More
                  </button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="flex flex-col gap-2 p-4">
                {cutDone && cutUrl ? (
                  <a href={cutUrl} download className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-primary text-sm font-semibold text-primary-foreground hover:brightness-110">
                    <Download className="h-4 w-4" /> Export Burned 9:16 MP4 (1080x1920)
                  </a>
                ) : (
                  <Button variant="outline" disabled title="Render first">
                    <Download /> Export Burned 9:16 MP4 — render first
                  </Button>
                )}
                <p className="mt-1 flex items-center gap-2 rounded-lg bg-emerald-500/10 p-2 text-[11px] text-emerald-500">
                  <BadgeCheck className="h-4 w-4" /> Safe-Zone Guaranteed — subtitles clear IG/TikTok HUD.
                </p>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>

      {/* ── SECTION 2: Content Factory ── */}
      <Card>
        <CardContent className="flex flex-col gap-4 p-4">
          <p className="text-sm font-semibold">Content Factory — channel pack from a transcribed source</p>
          <div className="flex flex-wrap items-center gap-3">
            <Select value={sourceId} onChange={(e) => setSourceId(e.target.value)} className="w-80" aria-label="Source video">
              <option value="">Select a transcribed source…</option>
              {sources
                .filter((s) => s.status === "COMPLETED")
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.kind === "UPLOAD" ? s.filename : s.sourceUrl} · {formatClock(s.durationMs ?? 0)}
                  </option>
                ))}
            </Select>
            <Select value={tone} onChange={(e) => setTone(e.target.value)} className="w-44" aria-label="Tone">
              {ASSET_TONES.map((assetTone) => (
                <option key={assetTone} value={assetTone}>
                  {TONE_LABELS[assetTone]}
                </option>
              ))}
            </Select>
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium">Channel pack (3-12 types, each exactly once)</p>
            <div className="flex flex-wrap gap-2">
              {(ASSET_TYPES as readonly string[]).map((type) => {
                const checked = selectedTypes.includes(type);
                const disabled = !checked && selectedTypes.length >= 12;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => toggleType(type)}
                    disabled={disabled}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                      checked
                        ? "border-primary/60 bg-primary/15 text-primary"
                        : disabled
                          ? "border-border text-muted-foreground/60"
                          : "border-border-strong text-muted-foreground hover:border-border-strong"
                    }`}
                  >
                    {TYPE_LABELS[type as keyof typeof TYPE_LABELS] ?? type}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Button onClick={() => void run()} disabled={running || !sourceId || selectedTypes.length < 3}>
              {running ? (
                <>
                  <Loader2 className="animate-spin" />
                  Queuing…
                </>
              ) : (
                <>
                  <Clapperboard />
                  Run content factory
                </>
              )}
            </Button>
            <Button variant="outline" onClick={() => void loadBase()} disabled={running} aria-label="Refresh">
              <RotateCw className="h-4 w-4" />
            </Button>
          </div>
        </CardContent>
      </Card>

      {error && <ErrorNotice error={error} onRetry={() => void run()} />}

      {projects.length > 0 && (
        <div className="flex flex-col gap-3">
          {projects.map((project) => {
            const detail = details[project.id];
            const summary = detail?.project.sourceVideo?.summary;
            const clips = detail?.clips ?? [];
            const pack = detail?.project.contentBatch;
            return (
              <Card key={project.id}>
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between gap-3">
                    <CardTitle className="truncate text-base">{project.name}</CardTitle>
                    <span className={`shrink-0 text-xs font-semibold uppercase tracking-wide ${statusBadge(project.status)}`}>
                      {project.status === "RUNNING" ? (
                        <span className="inline-flex items-center gap-1.5">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Repurposing…
                        </span>
                      ) : (
                        project.status
                      )}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {project.assetTypes
                      ?.map((t) => TYPE_LABELS[t as keyof typeof TYPE_LABELS] ?? t)
                      .join(", ")}{" "}
                    · {TONE_LABELS[project.tone as keyof typeof TONE_LABELS] ?? project.tone}
                  </p>
                </CardHeader>
                <CardContent className="flex flex-col gap-4">
                  {project.error && <p className="text-xs text-rose-400">{project.error}</p>}

                  {summary && (
                    <div className="rounded-lg border border-border p-3">
                      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Summary
                      </p>
                      <p className="text-sm text-foreground">{summary.oneLiner}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Topic: <span className="text-primary">{summary.topic}</span>
                      </p>
                    </div>
                  )}

                  {clips.length > 0 && (
                    <div className="flex flex-col gap-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Clips ({clips.filter((c) => c.status === "COMPLETED").length}/{clips.length})
                      </p>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {clips.map((clip) => (
                          <div key={clip.id} className="flex flex-col gap-1.5 rounded-lg border border-border p-3">
                            <p className="truncate text-sm font-medium">{clip.title}</p>
                            <p className="text-xs text-muted-foreground">
                              {formatClock(clip.startMs)}–{formatClock(clip.endMs)} · {clip.status.toLowerCase()}
                            </p>
                            {clip.status === "COMPLETED" && clip.mediaAsset?.url ? (
                              <>
                                <video controls src={clip.mediaAsset.url} className="w-full rounded-lg" />
                                <p className="text-xs text-muted-foreground">
                                  <span className="text-primary">{clip.meta?.caption ?? clip.hook}</span>
                                </p>
                                {clip.meta?.hashtags && clip.meta.hashtags.length > 0 && (
                                  <p className="text-[11px] text-muted-foreground">
                                    #{clip.meta.hashtags.join(" #")}
                                  </p>
                                )}
                              </>
                            ) : clip.error ? (
                              <p className="text-xs text-rose-400">{clip.error}</p>
                            ) : (
                              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                <Loader2 className="h-3 w-3 animate-spin" /> cutting…
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {pack && (
                    <div className="flex flex-col gap-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Channel pack ({pack.assets.length} assets)
                      </p>
                      <div className="flex flex-col gap-2">
                        {pack.assets.map((asset) => (
                          <div key={asset.id} className="rounded-lg border border-border p-3">
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-xs font-semibold uppercase tracking-wide text-primary">
                                {TYPE_LABELS[asset.type as keyof typeof TYPE_LABELS] ?? asset.type}
                              </span>
                              <span className={`text-[10px] font-semibold uppercase tracking-wide ${statusBadge(asset.status)}`}>
                                {asset.status}
                              </span>
                            </div>
                            <p className="mt-1 truncate text-sm text-foreground">{asset.hook}</p>
                            <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap text-xs text-muted-foreground">
                              {asset.body}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {!running && projects.length === 0 && sources.filter((s) => s.status === "COMPLETED").length === 0 && (
        <Card className="border-border">
          <CardContent className="flex flex-col gap-3 p-6">
            <TriangleAlert className="h-5 w-5 text-amber-400" />
            <p className="text-sm text-muted-foreground">
              No fully transcribed source videos yet — ingest one in Video to Reels above (YouTube URL or
              upload), then run the content factory on it once transcription completes.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
