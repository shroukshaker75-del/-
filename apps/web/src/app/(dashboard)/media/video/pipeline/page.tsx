"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  Captions,
  Check,
  Clapperboard,
  Copy,
  Download,
  Film,
  Loader2,
  MousePointerClick,
  Music,
  Scissors,
  Search,
  Sparkles,
  Trash2,
  Upload,
  VolumeX,
} from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { ErrorNotice } from "@/components/ErrorNotice";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toErrorDescription, describeError, type ErrorDescription } from "@/lib/error-guidance";
import { getOrgId } from "@/lib/org-client";
import { MUSIC_MOODS, type LibraryTrack } from "@/lib/commons-music";

// ─── Edit Studio (YouTuber auto-editor) ──────────────────────────────────────
// Upload a long video once, answer 5 questions, get a finished edit:
//   Q1 subtitles (+ style) — timed from the Whisper transcript when present.
//   Q2 post caption — saved onto the version for copy/paste.
//   Q3 silence-cut — real silencedetect numbers, 3 presets.
//   Q4 cut a specific part — keep-only or remove, with a review player.
//   Q5 B-roll scenes — Pexels search → pick → insert (cutaway) or overlay
//      (picture-in-picture while you keep talking). Add as many as you like.
// Structural edits run first, the transcript is re-timed through the exact
// same transforms, and captions burn last — subtitles always match the final
// cut. Every run is a version: review, download, chain ("use as base"), delete.

interface SourceRow {
  id: string;
  kind: "UPLOAD" | "YOUTUBE";
  filename: string | null;
  sourceUrl: string | null;
  durationMs: number | null;
  status: string;
  error: string | null;
  createdAt: string;
}

interface Analysis {
  sourceVideoId: string;
  status: string;
  durationSeconds: number;
  width: number;
  height: number;
  hasAudio: boolean;
  silences: { start: number; end: number }[];
  silenceCount: number;
  silenceSource: "speech" | "audio";
  removableSeconds: number;
  hasTranscript: boolean;
  transcriptSegments: number;
  transcribed: boolean;
}

interface SubtitleStyleValue {
  font: string;
  fill: string;
  highlight: string;
  stroke: number;
  animation: "karaoke" | "word-pop" | "fade";
  position: "lower-third" | "center" | "top";
}

const STYLE_PRESETS: Record<string, { label: string; hint: string; style: SubtitleStyleValue }> = {
  viral: {
    label: "Viral Karaoke",
    hint: "Yellow word-by-word highlight, lower third",
    style: { font: "Arial Black", fill: "#ffffff", highlight: "#ffd54a", stroke: 3, animation: "karaoke", position: "lower-third" },
  },
  clean: {
    label: "Clean Fade",
    hint: "Plain white lines, lower third",
    style: { font: "Arial", fill: "#ffffff", highlight: "#ffffff", stroke: 2, animation: "fade", position: "lower-third" },
  },
  pop: {
    label: "Word Pop",
    hint: "Cyan per-word pop, lower third",
    style: { font: "Verdana", fill: "#ffffff", highlight: "#00e5ff", stroke: 3, animation: "word-pop", position: "lower-third" },
  },
  top: {
    label: "Top Minimal",
    hint: "Small lines pinned to the top",
    style: { font: "Arial", fill: "#ffffff", highlight: "#ffd54a", stroke: 2, animation: "fade", position: "top" },
  },
};

const SILENCE_PRESET_LABELS: Record<string, string> = {
  aggressive: "Aggressive · gaps ≥ 0.5s",
  balanced: "Balanced · gaps ≥ 0.8s",
  gentle: "Gentle · gaps ≥ 1.2s",
};

interface BrollCandidate {
  pexelsId: number;
  previewImage: string | null;
  pageUrl: string;
  videographer: string | null;
  downloadUrl: string;
  width: number;
  height: number;
}

interface AddedBroll {
  key: string;
  query: string;
  downloadUrl: string;
  videographer: string | null;
  atSeconds: number;
  durationSeconds: number;
  mode: "insert" | "overlay";
}

interface VersionRow {
  id: string;
  status: string;
  url: string | null;
  prompt: string | null;
  error: string | null;
  createdAt: string;
  ops: string[];
  baseAssetId: string | null;
  inputDuration: number | null;
  outputDuration: number | null;
  silenceRemovedSeconds: number | null;
  silencesCut: number | null;
  captionsBurned: number | null;
  captionSource: string;
  brollsApplied: { query: string; mode: string; at: number; duration: number }[];
  caption: string | null;
  outputFormat: "vertical" | "youtube";
  outputWidth: number | null;
  outputHeight: number | null;
  musicApplied: boolean;
  musicVolume: number | null;
  musicLabel: string | null;
  silenceSource: "speech" | "audio";
  denoiseApplied: "light" | "medium" | null;
}

/** Plain-words stage labels for the source pipeline — never "PLANNING". */
const SOURCE_STAGE_LABEL: Record<string, string> = {
  PENDING: "Waiting in line…",
  DOWNLOADING: "Downloading from YouTube…",
  INGESTING: "Reading your video…",
  TRANSCRIBING: "Writing down every word (takes a few minutes)…",
  PLANNING: "Picking the best moments…",
  COMPLETED: "Ready",
  FAILED: "Failed",
};

/**
 * Visual timeline: the whole video as one bar. Silent gaps glow red, the
 * keep/remove range shades blue, each added scene plants a flag. Clicking
 * anywhere jumps the review player there — no more guessing second numbers.
 */
function Timeline(props: {
  duration: number;
  silences: { start: number; end: number }[];
  keepStart: number | null;
  keepEnd: number | null;
  cutMode: "off" | "keep" | "remove";
  brolls: AddedBroll[];
  playhead: number;
  onSeek: (seconds: number) => void;
}) {
  const { duration } = props;
  if (!(duration > 0)) return null;
  const left = (t: number) => `${Math.min(100, Math.max(0, (t / duration) * 100))}%`;
  const widthOf = (a: number, b: number) =>
    `${Math.min(100, Math.max(0, ((b - a) / duration) * 100))}%`;
  const rangeActive =
    props.cutMode !== "off" &&
    props.keepStart !== null &&
    props.keepEnd !== null &&
    props.keepEnd > props.keepStart;
  return (
    <div className="flex flex-col gap-1">
      <div
        role="slider"
        aria-label="Video timeline — click to jump the preview"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(props.playhead)}
        tabIndex={0}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
          props.onSeek(ratio * duration);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") props.onSeek(Math.max(0, props.playhead - 5));
          if (e.key === "ArrowRight") props.onSeek(Math.min(duration, props.playhead + 5));
        }}
        className="relative h-12 cursor-pointer overflow-hidden rounded-lg bg-white/[0.05] outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        {/* silent gaps */}
        {props.silences.map((s, i) => (
          <div
            key={i}
            title={`Silent gap ${s.start.toFixed(1)}s–${s.end.toFixed(1)}s`}
            className="absolute top-0 h-full bg-rose-500/40"
            style={{ left: left(s.start), width: widthOf(s.start, s.end) }}
          />
        ))}
        {/* keep/remove range */}
        {rangeActive && (
          <div
            title={props.cutMode === "keep" ? "Kept part" : "Removed part"}
            className={`absolute top-0 h-full ${props.cutMode === "keep" ? "bg-emerald-500/30" : "bg-rose-600/30"}`}
            style={{ left: left(props.keepStart as number), width: widthOf(props.keepStart as number, props.keepEnd as number) }}
          />
        )}
        {/* scene flags */}
        {props.brolls.map((b) => (
          <div
            key={b.key}
            title={`${b.mode === "overlay" ? "Overlay" : "Insert"} “${b.query}” @${b.atSeconds}s`}
            className={`absolute top-0 h-full w-1 ${b.mode === "overlay" ? "bg-cyan-400" : "bg-violet-400"}`}
            style={{ left: left(b.atSeconds) }}
          />
        ))}
        {/* playhead */}
        <div className="absolute top-0 h-full w-0.5 bg-primary" style={{ left: left(props.playhead) }} />
        {/* second ticks */}
        <div className="absolute inset-x-0 bottom-0 flex justify-between px-1 text-[9px] text-muted-foreground">
          <span>0:00</span>
          <span>{formatClock(duration / 2)}</span>
          <span>{formatClock(duration)}</span>
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">
        <span className="mr-2 inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm bg-rose-500/60" /> silent gap</span>
        <span className="mr-2 inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm bg-cyan-400" /> overlay scene</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm bg-violet-400" /> full-screen scene</span>
      </p>
    </div>
  );
}

function formatClock(totalSeconds: number | null): string {
  if (totalSeconds === null || !Number.isFinite(totalSeconds)) return "—";
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function QuestionShell(props: {
  n: string;
  title: string;
  hint: string;
  enabled: boolean;
  onToggle: () => void;
  children?: React.ReactNode;
}) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-4">
        <label className="flex cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            checked={props.enabled}
            onChange={props.onToggle}
            className="h-4 w-4 accent-primary"
            aria-label={props.title}
          />
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary">
            {props.n}
          </span>
          <span className="flex-1">
            <span className="block text-sm font-semibold">{props.title}</span>
            <span className="block text-xs text-muted-foreground">{props.hint}</span>
          </span>
        </label>
        {props.enabled && props.children}
      </CardContent>
    </Card>
  );
}

export default function EditStudioPage() {
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [sourceId, setSourceId] = useState("");
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [ingesting, setIngesting] = useState(false);
  const [ingestError, setIngestError] = useState<ErrorDescription | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<ErrorDescription | null>(null);

  // ── Wizard answers ──
  const [wantSubtitles, setWantSubtitles] = useState(true);
  const [stylePreset, setStylePreset] = useState("viral");
  const [customText, setCustomText] = useState("");
  const [wantCaption, setWantCaption] = useState(false);
  const [postCaption, setPostCaption] = useState("");
  const [wantSilence, setWantSilence] = useState(true);
  const [silencePreset, setSilencePreset] = useState("balanced");
  const [cutMode, setCutMode] = useState<"off" | "keep" | "remove">("off");
  const [cutStart, setCutStart] = useState("");
  const [cutEnd, setCutEnd] = useState("");
  const [brolls, setBrolls] = useState<AddedBroll[]>([]);
  // Output shape: keep the source's vertical frame, or finish as YouTube 16:9
  // (blur-pad to 1920x1080). Default vertical — YouTube costs one more pass.
  const [ytFormat, setYtFormat] = useState<"vertical" | "youtube">("vertical");

  // ── B-roll search ──
  const [brollQuery, setBrollQuery] = useState("");
  const [brollOrientation, setBrollOrientation] = useState<"landscape" | "portrait">("landscape");
  const [brollSearching, setBrollSearching] = useState(false);
  const [brollCandidates, setBrollCandidates] = useState<BrollCandidate[]>([]);
  const [brollError, setBrollError] = useState<ErrorDescription | null>(null);
  const [brollAt, setBrollAt] = useState("");
  const [brollDur, setBrollDur] = useState("4");
  const [brollMode, setBrollMode] = useState<"insert" | "overlay">("overlay");
  const [brollOpen, setBrollOpen] = useState(false);

  // ── Q6 background music ──
  const [wantMusic, setWantMusic] = useState(false);
  const [musicId, setMusicId] = useState<string | null>(null);
  const [musicName, setMusicName] = useState("");
  const [musicVolume, setMusicVolume] = useState(15);
  const [musicUploading, setMusicUploading] = useState(false);
  const [musicError, setMusicError] = useState<ErrorDescription | null>(null);
  const musicInputRef = useRef<HTMLInputElement>(null);
  // Public library (no upload needed): mood → Wikimedia Commons beds.
  const [musicTab, setMusicTab] = useState<"library" | "upload">("library");
  const [musicMood, setMusicMood] = useState("upbeat");
  const [musicTracks, setMusicTracks] = useState<LibraryTrack[]>([]);
  const [musicSearching, setMusicSearching] = useState(false);
  const [musicUrl, setMusicUrl] = useState<string | null>(null);

  // ── Q7 noise cleanup (on by default: phone footage is noisy) ──
  const [wantDenoise, setWantDenoise] = useState(true);
  const [denoiseStrength, setDenoiseStrength] = useState<"light" | "medium">("medium");

  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<ErrorDescription | null>(null);
  const [runNotice, setRunNotice] = useState<string | null>(null);
  const [versions, setVersions] = useState<VersionRow[]>([]);
  const [baseAssetId, setBaseAssetId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [playerTime, setPlayerTime] = useState(0);
  const previewRef = useRef<HTMLVideoElement>(null);

  const loadSources = useCallback(async () => {
    try {
      const res = await fetch("/api/media/video/source", {
        headers: { "x-organization-id": getOrgId() },
      });
      if (res.ok) {
        const body = (await res.json()) as { sources?: SourceRow[] };
        setSources(body.sources ?? []);
      }
    } catch {
      // best-effort
    }
  }, []);

  const loadVersions = useCallback(async (sid: string) => {
    if (!sid) {
      setVersions([]);
      return;
    }
    try {
      const res = await fetch(
        `/api/media/video/edit/versions?sourceVideoId=${encodeURIComponent(sid)}`,
        { headers: { "x-organization-id": getOrgId() } },
      );
      if (res.ok) {
        const body = (await res.json()) as { versions?: VersionRow[] };
        setVersions(body.versions ?? []);
      }
    } catch {
      // best-effort
    }
  }, []);

  useEffect(() => {
    void loadSources();
  }, [loadSources]);

  useEffect(() => {
    if (!sourceId && sources.length > 0) setSourceId(sources[0].id);
  }, [sources, sourceId]);

  useEffect(() => {
    setAnalysis(null);
    setBaseAssetId(null);
    void loadVersions(sourceId);
  }, [sourceId, loadVersions]);

  const openVersions = versions.some((v) => v.status === "PENDING");
  useEffect(() => {
    if (!openVersions || !sourceId) return;
    const timer = setInterval(() => void loadVersions(sourceId), 6000);
    return () => clearInterval(timer);
  }, [openVersions, sourceId, loadVersions]);

  const analyze = useCallback(async () => {
    if (!sourceId) return;
    setAnalyzing(true);
    setAnalysisError(null);
    try {
      const res = await fetch("/api/media/video/edit/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({ sourceVideoId: sourceId }),
      });
      const body = (await res.json()) as Analysis & { error?: string; message?: string };
      if (!res.ok) {
        setAnalysisError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Analysis failed." }));
        return;
      }
      setAnalysis(body);
    } catch {
      setAnalysisError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not reach the analyzer." }));
    } finally {
      setAnalyzing(false);
    }
  }, [sourceId]);

  const ingestYouTube = async () => {
    if (!youtubeUrl.trim()) return;
    setIngesting(true);
    setIngestError(null);
    try {
      const res = await fetch("/api/media/video/source", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({ kind: "YOUTUBE", url: youtubeUrl }),
      });
      const body = (await res.json()) as { error?: string; message?: string; sourceVideoId?: string };
      if (!res.ok) {
        setIngestError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Could not queue the YouTube source." }));
        return;
      }
      setYoutubeUrl("");
      await loadSources();
      if (body.sourceVideoId) setSourceId(body.sourceVideoId);
    } catch {
      setIngestError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not reach the video agent." }));
    } finally {
      setIngesting(false);
    }
  };

  const onFileChosen = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setIngesting(true);
    setIngestError(null);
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
        setIngestError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Could not upload the video." }));
        return;
      }
      await loadSources();
      if (body.sourceVideoId) setSourceId(body.sourceVideoId);
    } catch {
      setIngestError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not upload the video." }));
    } finally {
      setIngesting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const searchBroll = async () => {
    if (!brollQuery.trim()) return;
    setBrollSearching(true);
    setBrollError(null);
    try {
      const res = await fetch("/api/media/video/edit/search-broll", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({ query: brollQuery.trim(), orientation: brollOrientation }),
      });
      const body = (await res.json()) as {
        candidates?: BrollCandidate[];
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        setBrollError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Search failed." }));
        return;
      }
      setBrollCandidates(body.candidates ?? []);
      if ((body.candidates ?? []).length === 0) setBrollError(describeError("NOT_FOUND", "No stock scenes found — try another keyword."));
    } catch {
      setBrollError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not reach the stock search." }));
    } finally {
      setBrollSearching(false);
    }
  };

  const addBroll = (candidate: BrollCandidate) => {
    const at = Number(brollAt);
    const dur = Math.min(15, Math.max(1, Number(brollDur) || 4));
    if (!Number.isFinite(at) || at < 0) {
      setBrollError(describeError("VALIDATION_FAILED", "Set the scene time in seconds first (tip: use the preview's current time)."));
      return;
    }
    if (brolls.length >= 10) {
      setBrollError(describeError("VALIDATION_FAILED", "Max 10 scenes per run — run again on the version to add more."));
      return;
    }
    setBrolls((current) => [
      ...current,
      {
        key: `${candidate.pexelsId}-${Date.now()}`,
        query: brollQuery.trim(),
        downloadUrl: candidate.downloadUrl,
        videographer: candidate.videographer,
        atSeconds: at,
        durationSeconds: dur,
        mode: brollMode,
      },
    ]);
  };

  const useCurrentTime = (setter: (v: string) => void) => {
    if (previewRef.current) setter(previewRef.current.currentTime.toFixed(1));
  };

  const onMusicChosen = async (event: ChangeEvent<HTMLInputElement>) => {    const file = event.target.files?.[0];
    if (!file) return;
    setMusicUploading(true);
    setMusicError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/media/video/edit/music", {
        method: "POST",
        headers: { "x-organization-id": getOrgId() },
        body: form,
      });
      const body = (await res.json()) as { musicId?: string; filename?: string; error?: string; message?: string };
      if (!res.ok || !body.musicId) {
        setMusicError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Could not upload the track." }));
        return;
      }
      setMusicId(body.musicId);
      setMusicName(body.filename ?? file.name);
      setMusicUrl(null);
    } catch {
      setMusicError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not upload the track." }));
    } finally {
      setMusicUploading(false);
      if (musicInputRef.current) musicInputRef.current.value = "";
    }
  };

  const searchLibrary = async (mood: string) => {
    setMusicMood(mood);
    setMusicSearching(true);
    setMusicError(null);
    try {
      const res = await fetch("/api/media/video/edit/music/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({ mood }),
      });
      const body = (await res.json()) as { tracks?: LibraryTrack[]; error?: string; message?: string };
      if (!res.ok) {
        setMusicError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Library search failed." }));
        return;
      }
      setMusicTracks(body.tracks ?? []);
      if ((body.tracks ?? []).length === 0) {
        setMusicError(describeError("NOT_FOUND", "No free tracks in this mood — try another."));
      }
    } catch {
      setMusicError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not reach the music library." }));
    } finally {
      setMusicSearching(false);
    }
  };

  const pickTrack = (track: LibraryTrack) => {
    setMusicUrl(track.url);
    setMusicId(null);
    setMusicName(track.artist ? `${track.title} — ${track.artist}` : track.title);
  };

  const previewCut = () => {
    const t = Number(cutStart);
    if (previewRef.current && Number.isFinite(t) && t >= 0) {
      previewRef.current.currentTime = t;
      void previewRef.current.play().catch(() => undefined);
    }
  };

  const seekPreview = (seconds: number) => {
    if (previewRef.current && Number.isFinite(seconds) && seconds >= 0) {
      previewRef.current.currentTime = seconds;
      setPlayerTime(seconds);
    }
  };

  const run = async () => {
    if (!sourceId) return;
    setRunning(true);
    setRunError(null);
    setRunNotice(null);
    try {
      const start = Number(cutStart);
      const end = Number(cutEnd);
      const res = await fetch("/api/media/video/edit/run", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({
          sourceVideoId: sourceId,
          ...(baseAssetId ? { baseAssetId } : {}),
          ...(cutMode === "keep" && Number.isFinite(start) && Number.isFinite(end)
            ? { keepRange: { start, end } }
            : {}),
          ...(cutMode === "remove" && Number.isFinite(start) && Number.isFinite(end)
            ? { removeRange: { start, end } }
            : {}),
          silence: { enabled: wantSilence, preset: silencePreset },
          brolls: brolls.map((b) => ({
            query: b.query,
            downloadUrl: b.downloadUrl,
            atSeconds: b.atSeconds,
            durationSeconds: b.durationSeconds,
            mode: b.mode,
          })),
          captions: {
            enabled: wantSubtitles,
            ...(customText.trim() ? { text: customText.trim().slice(0, 4000) } : {}),
            style: STYLE_PRESETS[stylePreset]?.style ?? STYLE_PRESETS.viral.style,
          },
          output: { format: ytFormat },
          ...(wantDenoise ? { denoise: { enabled: true, strength: denoiseStrength } } : {}),
          ...(wantMusic && (musicId || musicUrl)
            ? {
                music: {
                  enabled: true,
                  ...(musicId ? { musicId } : {}),
                  ...(musicUrl ? { musicUrl } : {}),
                  ...(musicName ? { musicLabel: musicName.slice(0, 120) } : {}),
                  volume: Math.min(0.5, Math.max(0.05, musicVolume / 100)),
                },
              }
            : {}),
          ...(postCaption.trim() && wantCaption ? { caption: postCaption.trim().slice(0, 2200) } : {}),
        }),
      });
      const body = (await res.json()) as { error?: string; message?: string; issues?: unknown; warnings?: string[] };
      if (!res.ok) {
        setRunError(
          toErrorDescription({
            status: res.status,
            error: body.error ?? `HTTP ${res.status}`,
            message:
              body.message ??
              (body.error === "Validation failed"
                ? `Check the wizard answers: ${JSON.stringify(body.issues).slice(0, 300)}`
                : "Could not start the edit."),
          }),
        );
        return;
      }
      await loadVersions(sourceId);
      if (Array.isArray(body.warnings) && body.warnings.length > 0) {
        setRunNotice(body.warnings.join(" "));
      }
    } catch {
      setRunError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not reach the edit engine." }));
    } finally {
      setRunning(false);
    }
  };
  const deleteVersion = async (id: string) => {
    setDeletingId(id);
    try {
      const res = await fetch(`/api/media/video/${id}`, {
        method: "DELETE",
        headers: { "x-organization-id": getOrgId() },
      });
      if (res.ok) {
        setVersions((current) => current.filter((v) => v.id !== id));
        if (baseAssetId === id) setBaseAssetId(null);
      }
    } finally {
      setDeletingId(null);
    }
  };

  const copyCaption = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((current) => (current === id ? null : current)), 2000);
    } catch {
      // clipboard unavailable — text stays visible
    }
  };

  const previewUrl = sourceId ? `/api/media/video/edit/preview?sourceVideoId=${encodeURIComponent(sourceId)}` : null;
  const selectedSource = sources.find((s) => s.id === sourceId) ?? null;
  // Keep the source list fresh while the pipeline chews: transcription +
  // highlight-picking take minutes, and a frozen "transcribing" label is what
  // makes it look like nothing is happening.
  const sourceBusy =
    !!selectedSource && selectedSource.status !== "COMPLETED" && selectedSource.status !== "FAILED";
  useEffect(() => {
    if (!sourceBusy) return;
    const timer = setInterval(() => void loadSources(), 6000);
    return () => clearInterval(timer);
  }, [sourceBusy, loadSources]);
  // Transcript lands minutes after upload: if the user analyzed early (audio
  // mode, weak on noisy rooms), re-analyze automatically once Ready so the
  // pause numbers upgrade to speech mode without a second click.
  const prevSourceStatus = useRef<string | null>(null);
  useEffect(() => {
    const st = selectedSource?.status ?? null;
    const was = prevSourceStatus.current;
    prevSourceStatus.current = st;
    if (was && was !== "COMPLETED" && st === "COMPLETED" && analysis && analysis.silenceSource === "audio") {
      void analyze();
    }
  }, [selectedSource?.status, analysis, analyze]);
  const canRun =
    !running &&
    !!sourceId &&
    (wantSubtitles ||
      wantSilence ||
      cutMode !== "off" ||
      brolls.length > 0 ||
      wantDenoise ||
      (wantMusic && !!(musicId || musicUrl)) ||
      (wantCaption && postCaption.trim().length > 0));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Edit Studio"
        description="Upload a long video, answer 7 questions, get a finished edit — subtitles, silence-cut, section cuts, stock B-roll cutaways and overlays, background music, noise cleanup. Every run is a reviewable version you can chain."
      />

      {/* ── Upload / select ── */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4">
          <p className="text-sm font-semibold">1 · Your footage</p>
          <div className="flex flex-col gap-2 md:flex-row">
            <Input
              value={youtubeUrl}
              onChange={(e) => setYoutubeUrl(e.target.value)}
              placeholder="…or paste a YouTube link"
              aria-label="YouTube URL"
              className="flex-1"
            />
            <div className="flex flex-wrap gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="video/*"
                className="hidden"
                aria-label="Upload video"
                onChange={(e) => void onFileChosen(e)}
              />
              <Button variant="outline" onClick={() => fileInputRef.current?.click()} disabled={ingesting}>
                {ingesting ? <Loader2 className="animate-spin" /> : <Upload />} Upload (up to 512MB)
              </Button>
              <Button onClick={() => void ingestYouTube()} disabled={ingesting || !youtubeUrl.trim()}>
                {ingesting ? <Loader2 className="animate-spin" /> : <Film />} Ingest
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
              className="w-80"
              aria-label="Source video"
            >
              <option value="">Select a video…</option>
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {(s.kind === "UPLOAD" ? s.filename : s.sourceUrl)?.slice(0, 60) ?? s.id} ·{" "}
                  {s.status.toLowerCase()}
                </option>
              ))}
            </Select>
            <Button variant="outline" size="sm" onClick={() => void analyze()} disabled={!sourceId || analyzing}>
              {analyzing ? <Loader2 className="animate-spin" /> : <Search />} Analyze gaps
            </Button>
            {selectedSource?.status !== "COMPLETED" && selectedSource && (
              <span className="text-xs text-amber-400">
                {SOURCE_STAGE_LABEL[selectedSource.status] ?? selectedSource.status.toLowerCase()} — editing works now, no need to wait.
              </span>
            )}
          </div>
          {ingestError && <ErrorNotice error={ingestError} />}
          {analysisError && <ErrorNotice error={analysisError} onRetry={() => void analyze()} />}
          {analysis && (
            <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <div className="rounded-lg bg-white/[0.03] p-2">
                <p className="text-muted-foreground">Length</p>
                <p className="font-semibold">{formatClock(analysis.durationSeconds)}</p>
              </div>
              <div className="rounded-lg bg-white/[0.03] p-2">
                <p className="text-muted-foreground">Silent gaps</p>
                <p className="font-semibold">
                  {analysis.hasAudio ? `${analysis.silenceCount} ${analysis.silenceSource === "speech" ? "pauses" : "gaps"}` : "no audio track"}
                </p>
              </div>
              <div className="rounded-lg bg-white/[0.03] p-2">
                <p className="text-muted-foreground">Removable</p>
                <p className="font-semibold text-emerald-500">~{Math.max(0, analysis.removableSeconds).toFixed(1)}s</p>
              </div>
              <div className="rounded-lg bg-white/[0.03] p-2">
                <p className="text-muted-foreground">Transcript</p>
                <p className="font-semibold">
                  {analysis.hasTranscript ? `${analysis.transcriptSegments} segments` : "not yet — burn from custom text"}
                </p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Review player ── */}
      {previewUrl && (
        <Card>
          <CardContent className="flex flex-col gap-2 p-4">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <MousePointerClick className="h-4 w-4 text-primary" /> Review — find your cut points here
            </p>
            <video
              ref={previewRef}
              key={previewUrl}
              controls
              src={previewUrl}
              className="max-h-[420px] w-full rounded-lg bg-black"
              onTimeUpdate={(e) => setPlayerTime(e.currentTarget.currentTime)}
            />
            <p className="text-xs text-muted-foreground">
              Current time: <span className="font-mono text-foreground">{playerTime.toFixed(1)}s</span>
              {analysis ? ` / ${formatClock(analysis.durationSeconds)}` : ""}
            </p>
            {analysis && (
              <Timeline
                duration={analysis.durationSeconds}
                silences={analysis.silences}
                keepStart={Number.isFinite(Number(cutStart)) && cutStart.trim() !== "" ? Number(cutStart) : null}
                keepEnd={Number.isFinite(Number(cutEnd)) && cutEnd.trim() !== "" ? Number(cutEnd) : null}
                cutMode={cutMode}
                brolls={brolls}
                playhead={playerTime}
                onSeek={seekPreview}
              />
            )}
          </CardContent>
        </Card>
      )}

      {/* ── Q1 subtitles ── */}
      <QuestionShell
        n="1"
        title="Want subtitles?"
        hint={analysis?.hasTranscript ? "Timed word-for-word from your transcript." : "No transcript yet — timed from it when it lands, or burn custom text now."}
        enabled={wantSubtitles}
        onToggle={() => setWantSubtitles((v) => !v)}
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {Object.entries(STYLE_PRESETS).map(([key, preset]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStylePreset(key)}
              title={preset.hint}
              className={`rounded-lg border p-2 text-left text-xs transition-colors ${
                stylePreset === key
                  ? "border-primary/60 bg-primary/[0.06]"
                  : "border-border hover:border-border-strong"
              }`}
            >
              <span className="block font-semibold">{preset.label}</span>
              <span className="block text-muted-foreground">{preset.hint}</span>
            </button>
          ))}
        </div>
        {!analysis?.hasTranscript && (
          <Textarea
            value={customText}
            onChange={(e) => setCustomText(e.target.value)}
            rows={2}
            maxLength={4000}
            placeholder="Optional: custom subtitle text to burn (used until transcription lands)…"
            aria-label="Custom subtitle text"
          />
        )}
      </QuestionShell>

      {/* ── Q2 caption ── */}
      <QuestionShell
        n="2"
        title="Post caption?"
        hint="Saved onto the finished version — copy it straight to YouTube / TikTok."
        enabled={wantCaption}
        onToggle={() => setWantCaption((v) => !v)}
      >
        <Textarea
          value={postCaption}
          onChange={(e) => setPostCaption(e.target.value)}
          rows={3}
          maxLength={2200}
          placeholder="Write the title + description + hashtags for this video…"
          aria-label="Post caption"
        />
      </QuestionShell>

      {/* ── Q3 silence ── */}
      <QuestionShell
        n="3"
        title="Cut the silent gaps?"
        hint={
          analysis
            ? `Detected ${analysis.silenceCount} ${analysis.silenceSource === "speech" ? "speech pauses" : "gaps"} · ~${Math.max(0, analysis.removableSeconds).toFixed(1)}s removable.`
            : selectedSource && selectedSource.status !== "COMPLETED"
              ? "Transcript still being written — audio detection misses pauses under room noise. Wait for Ready, then Analyze again."
              : "Analyze the video above to see real gap numbers first."
        }
        enabled={wantSilence}
        onToggle={() => setWantSilence((v) => !v)}
      >
        <div className="flex flex-wrap gap-2">
          {Object.entries(SILENCE_PRESET_LABELS).map(([key, label]) => (
            <Button
              key={key}
              variant={silencePreset === key ? "default" : "outline"}
              size="sm"
              onClick={() => setSilencePreset(key)}
            >
              <VolumeX /> {label}
            </Button>
          ))}
        </div>
      </QuestionShell>

      {/* ── Q4 section cut ── */}
      <QuestionShell
        n="4"
        title="Cut a specific part?"
        hint="Keep only the good part, or remove one section (an intro ramble, a mistake…)."
        enabled={cutMode !== "off"}
        onToggle={() => setCutMode((m) => (m === "off" ? "keep" : "off"))}
      >
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1 rounded-lg bg-white/[0.03] p-0.5">
            {(["keep", "remove"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setCutMode(m)}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  cutMode === m ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {m === "keep" ? "Keep only…" : "Remove…"}
              </button>
            ))}
          </div>
          <Input
            value={cutStart}
            onChange={(e) => setCutStart(e.target.value)}
            placeholder="start (s)"
            aria-label="Cut start seconds"
            className="w-28"
            inputMode="decimal"
          />
          <Input
            value={cutEnd}
            onChange={(e) => setCutEnd(e.target.value)}
            placeholder="end (s)"
            aria-label="Cut end seconds"
            className="w-28"
            inputMode="decimal"
          />
          <Button variant="outline" size="sm" onClick={() => useCurrentTime(setCutStart)}>
            Start = now
          </Button>
          <Button variant="outline" size="sm" onClick={() => useCurrentTime(setCutEnd)}>
            End = now
          </Button>
          <Button variant="outline" size="sm" onClick={previewCut}>
            <Scissors /> Preview start
          </Button>
        </div>
      </QuestionShell>

      {/* ── Q5 B-roll ── */}
      <QuestionShell
        n="5"
        title="Add example scenes?"
        hint="Talking about basketball? Drop a basketball scene in — full-screen cutaway (insert) or corner box while you keep talking (overlay). Stack as many as you like."
        enabled={brollOpen}
        onToggle={() => setBrollOpen((v) => !v)}
      >
        <div className="flex flex-col gap-2 md:flex-row">
          <Input
            value={brollQuery}
            onChange={(e) => setBrollQuery(e.target.value)}
            placeholder="e.g. basketball crowd cheering"
            aria-label="B-roll keyword"
            className="flex-1"
          />
          <Select
            value={brollOrientation}
            onChange={(e) => setBrollOrientation(e.target.value as "landscape" | "portrait")}
            className="w-36"
            aria-label="B-roll orientation"
          >
            <option value="landscape">Landscape</option>
            <option value="portrait">Portrait</option>
          </Select>
          <Button onClick={() => void searchBroll()} disabled={brollSearching || !brollQuery.trim()}>
            {brollSearching ? <Loader2 className="animate-spin" /> : <Search />} Find scenes
          </Button>
        </div>
        {brollError && <ErrorNotice error={brollError} />}
        {brollCandidates.length > 0 && (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Input
                value={brollAt}
                onChange={(e) => setBrollAt(e.target.value)}
                placeholder="at (s)"
                aria-label="Scene start seconds"
                className="w-24"
                inputMode="decimal"
              />
              <Button variant="outline" size="sm" onClick={() => useCurrentTime(setBrollAt)}>
                At = now
              </Button>
              <Select value={brollDur} onChange={(e) => setBrollDur(e.target.value)} className="w-28" aria-label="Scene duration">
                {["2", "3", "4", "5", "6", "8", "10"].map((d) => (
                  <option key={d} value={d}>
                    {d}s long
                  </option>
                ))}
              </Select>
              <div className="flex items-center gap-1 rounded-lg bg-white/[0.03] p-0.5">
                {(["overlay", "insert"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setBrollMode(m)}
                    title={m === "overlay" ? "Corner box — you keep talking" : "Full-screen cutaway — timeline grows"}
                    className={`rounded-md px-2.5 py-1 font-medium ${
                      brollMode === m ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {m === "overlay" ? "Overlay" : "Insert"}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              {brollCandidates.map((c) => (
                <button
                  key={c.pexelsId}
                  type="button"
                  onClick={() => addBroll(c)}
                  className="group overflow-hidden rounded-lg border border-border text-left hover:border-primary/60"
                  title={`Add this scene (${c.videographer ?? "Pexels"})`}
                >
                  {c.previewImage ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.previewImage} alt={c.videographer ?? "Stock scene"} className="aspect-video w-full object-cover" />
                  ) : (
                    <div className="flex aspect-video items-center justify-center bg-white/[0.03] text-xs text-muted-foreground">
                      Stock scene
                    </div>
                  )}
                  <span className="block truncate p-1.5 text-[11px] text-muted-foreground group-hover:text-foreground">
                    + Add · {c.videographer ?? "Pexels"}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
        {brolls.length > 0 && (
          <div className="flex flex-col gap-1.5">
            {brolls.map((b) => (
              <div key={b.key} className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 p-2 text-xs">
                <span className="rounded bg-primary/10 px-1.5 py-0.5 font-semibold text-primary">
                  {b.mode === "overlay" ? "Overlay" : "Insert"}
                </span>
                <span className="font-medium">“{b.query}”</span>
                <span className="text-muted-foreground">
                  @{b.atSeconds}s · {b.durationSeconds}s{b.videographer ? ` · ${b.videographer}` : ""}
                </span>
                <span className="flex-1" />
                <button
                  type="button"
                  onClick={() => setBrolls((current) => current.filter((x) => x.key !== b.key))}
                  className="rounded p-1 text-muted-foreground hover:text-rose-400"
                  aria-label={`Remove ${b.query}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </QuestionShell>

      {/* ── Q6 music ── */}
      <QuestionShell
        n="6"
        title="Music underneath?"
        hint="A quiet bed under your voice — pick a free track from the library or upload any mp3. It loops, fades in/out, and stays low so speech stays in front."
        enabled={wantMusic}
        onToggle={() => setWantMusic((v) => !v)}
      >
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-1 self-start rounded-lg bg-white/[0.03] p-0.5 text-xs">
            {(["library", "upload"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setMusicTab(t)}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  musicTab === t ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t === "library" ? "Free library" : "My mp3"}
              </button>
            ))}
          </div>
          {musicTab === "library" ? (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap gap-2">
                {Object.entries(MUSIC_MOODS).map(([key, mood]) => (
                  <Button
                    key={key}
                    variant={musicMood === key && musicTracks.length > 0 ? "default" : "outline"}
                    size="sm"
                    onClick={() => void searchLibrary(key)}
                    disabled={musicSearching}
                  >
                    {musicSearching && musicMood === key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    {mood.label}
                  </Button>
                ))}
              </div>
              {musicTracks.length === 0 && !musicSearching && !musicError && (
                <Button variant="outline" size="sm" onClick={() => void searchLibrary(musicMood)} className="self-start">
                  <Search className="h-3.5 w-3.5" /> Browse free tracks
                </Button>
              )}
              {musicTracks.map((t) => {
                const chosen = musicUrl === t.url;
                return (
                  <div key={t.url} className={`flex flex-col gap-1.5 rounded-lg border p-2 ${chosen ? "border-primary/60 bg-primary/[0.06]" : "border-border"}`}>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold">{t.title}</span>
                      {t.artist && <span className="text-muted-foreground">· {t.artist.slice(0, 40)}</span>}
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${t.attributionRequired ? "bg-amber-500/10 text-amber-500" : "bg-emerald-500/10 text-emerald-500"}`} title={t.attributionRequired ? "Free, but credit the artist when you publish" : "Free, no credit needed"}>
                        {t.attributionRequired ? `© ${t.license}` : t.license}
                      </span>
                      <span className="text-muted-foreground">{t.sizeMB}MB</span>
                      <span className="flex-1" />
                      <Button variant={chosen ? "default" : "outline"} size="sm" onClick={() => pickTrack(t)}>
                        {chosen ? (<><Check className="h-3.5 w-3.5" /> Picked</>) : "Use this"}
                      </Button>
                    </div>
                    <audio controls preload="metadata" src={t.url} className="h-8 w-full" />
                    {t.attributionRequired && chosen && (
                      <p className="text-[11px] text-amber-500">Free to use — paste this in your video description: “Music: {t.title}{t.artist ? ` by ${t.artist}` : ""} ({t.license})”.</p>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                ref={musicInputRef}
                type="file"
                accept="audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,audio/flac"
                className="hidden"
                aria-label="Upload music track"
                onChange={(e) => void onMusicChosen(e)}
              />
              <Button variant="outline" size="sm" onClick={() => musicInputRef.current?.click()} disabled={musicUploading}>
                {musicUploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Music className="h-3.5 w-3.5" />}
                {musicName && !musicUrl ? "Replace track" : "Upload mp3 (up to 32MB)"}
              </Button>
              {musicName && !musicUrl && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 font-medium text-primary">
                  <Music className="h-3 w-3" /> {musicName.slice(0, 40)}
                  <button
                    type="button"
                    onClick={() => { setMusicId(null); setMusicName(""); }}
                    className="font-bold"
                    aria-label="Remove track"
                  >
                    ✕
                  </button>
                </span>
              )}
            </div>
          )}
          {musicUrl && (
            <p className="text-xs text-muted-foreground">
              Picked: <span className="font-medium text-foreground">{musicName.slice(0, 60)}</span>
              {" · "}
              <button type="button" onClick={() => { setMusicUrl(null); if (!musicId) setMusicName(""); }} className="underline underline-offset-2">
                clear
              </button>
            </p>
          )}
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Loudness
            <input
              type="range"
              min={5}
              max={50}
              step={5}
              value={musicVolume}
              onChange={(e) => setMusicVolume(Number(e.target.value))}
              className="w-40 accent-primary"
              aria-label="Music loudness percent"
            />
            <span className="font-bold text-foreground">{musicVolume}%</span>
          </label>
          {musicError && <ErrorNotice error={musicError} />}
        </div>
      </QuestionShell>

      {/* ── Q7 denoise ── */}
      <QuestionShell
        n="7"
        title="Clean the background noise?"
        hint="Removes room hum and hiss from your voice, and hushes the pauses where nobody talks — fan, street, echo go quiet."
        enabled={wantDenoise}
        onToggle={() => setWantDenoise((v) => !v)}
      >
        <div className="flex flex-wrap gap-2">
          {(["light", "medium"] as const).map((s) => (
            <Button
              key={s}
              variant={denoiseStrength === s ? "default" : "outline"}
              size="sm"
              onClick={() => setDenoiseStrength(s)}
            >
              {s === "light" ? "Light · mild room tone" : "Medium · loud fan / street"}
            </Button>
          ))}
        </div>
      </QuestionShell>

      {/* ── Run ── */}
      <Card>
        <CardContent className="flex flex-col gap-2 p-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold">Finish as:</span>
            <div className="flex items-center gap-1 rounded-lg bg-white/[0.03] p-0.5">
              {(["vertical", "youtube"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setYtFormat(f)}
                  title={f === "youtube" ? "Blur-pad to 1920×1080 for YouTube" : "Keep the source frame (Shorts / Reels / TikTok)"}
                  className={`rounded-md px-2.5 py-1 font-medium ${
                    ytFormat === f ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {f === "youtube" ? "YouTube 16:9" : "Phone vertical"}
                </button>
              ))}
            </div>
            {ytFormat === "youtube" && (
              <span className="text-muted-foreground">Vertical footage gets a blurred-fill frame — no black bars.</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void run()} disabled={!canRun}>
              {running ? (
                <>
                  <Loader2 className="animate-spin" /> Starting edit…
                </>
              ) : (
                <>
                  <Clapperboard /> Run full edit
                </>
              )}
            </Button>
            {baseAssetId && (
              <span className="inline-flex items-center gap-2 rounded-full bg-primary/10 px-3 py-1 text-xs text-primary">
                Chaining on a previous version
                <button type="button" onClick={() => setBaseAssetId(null)} className="font-bold" aria-label="Clear base">
                  ✕
                </button>
              </span>
            )}
            {!canRun && !running && (
              <span className="text-xs text-muted-foreground">Answer at least one question above to run.</span>
            )}
          </div>
          {runError && <ErrorNotice error={runError} onRetry={() => void run()} />}
          {runNotice && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2 text-xs text-amber-300">{runNotice}</p>
          )}
          <p className="text-[11px] text-muted-foreground">
            Order: section cut → silence-cut → B-roll → subtitles burn last, re-timed to the final cut.
            Long videos render in the background — the version appears below when done.
          </p>
        </CardContent>
      </Card>

      {/* ── Versions ── */}
      {versions.length > 0 && (
        <Card data-tour="media-video-pipeline-versions-versions-length">
          <CardHeader>
            <CardTitle className="text-base">Versions · {versions.length}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {versions.map((v) => (
              <div key={v.id} className="flex flex-col gap-2 rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`text-xs font-semibold uppercase tracking-wide ${
                      v.status === "COMPLETED"
                        ? "text-emerald-400"
                        : v.status === "FAILED"
                          ? "text-rose-400"
                          : "text-amber-400"
                    }`}
                  >
                    {v.status === "PENDING" ? (
                      <span className="inline-flex items-center gap-1.5">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Editing…
                      </span>
                    ) : (
                      v.status
                    )}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {new Date(v.createdAt).toLocaleString()}
                  </span>
                  {v.outputFormat === "youtube" && (
                    <span className="rounded bg-rose-500/10 px-1.5 py-0.5 text-[11px] font-bold text-rose-400" title={`YouTube 16:9${v.outputWidth && v.outputHeight ? ` · ${v.outputWidth}×${v.outputHeight}` : ""}`}>
                      16:9 YouTube
                    </span>
                  )}
                  <span className="flex-1" />
                  {v.status === "COMPLETED" && v.url && (
                    <>
                      <a
                        href={v.url}
                        download
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:brightness-110"
                      >
                        <Download className="h-3.5 w-3.5" /> Download
                      </a>
                      <Button variant="outline" size="sm" onClick={() => setBaseAssetId(v.id)}>
                        <Sparkles /> Use as base
                      </Button>
                    </>
                  )}
                  {v.status !== "PENDING" && (
                    <button
                      type="button"
                      onClick={() => void deleteVersion(v.id)}
                      disabled={deletingId === v.id}
                      className="rounded p-1.5 text-muted-foreground hover:text-rose-400"
                      aria-label="Delete version"
                      title="Delete version"
                    >
                      {deletingId === v.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    </button>
                  )}
                </div>
                {v.ops.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {v.ops.map((op) => (
                      <span key={op} className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] text-muted-foreground">
                        {op}
                      </span>
                    ))}
                  </div>
                )}
                {v.status === "COMPLETED" && (
                  <p className="text-xs text-muted-foreground">
                    {formatClock(v.inputDuration)} → <span className="font-semibold text-foreground">{formatClock(v.outputDuration)}</span>
                    {typeof v.silenceRemovedSeconds === "number" && v.silenceRemovedSeconds > 0.05
                      ? ` · −${v.silenceRemovedSeconds.toFixed(1)}s silence (${v.silencesCut} ${v.silenceSource === "speech" ? "speech pauses" : "gaps"})`
                      : v.ops.includes("silence-cut")
                        ? " · checked — no silent gaps to cut"
                        : ""}
                    {typeof v.captionsBurned === "number" && v.captionsBurned > 0
                      ? ` · ${v.captionsBurned} subtitles (${v.captionSource === "transcript" ? "timed" : "text"})`
                      : ""}
                    {v.brollsApplied.length > 0
                      ? ` · ${v.brollsApplied.length} scene${v.brollsApplied.length === 1 ? "" : "s"}`
                      : ""}
                    {v.musicApplied
                      ? ` · music bed${v.musicLabel ? ` · ${v.musicLabel.slice(0, 40)}` : ""}${typeof v.musicVolume === "number" ? ` ${Math.round(v.musicVolume * 100)}%` : ""}`
                      : ""}
                    {v.denoiseApplied ? ` · noise-cleaned (${v.denoiseApplied})` : ""}
                  </p>
                )}
                {v.status === "COMPLETED" && v.url && (
                  <video controls src={v.url} className="max-h-[420px] w-full rounded-lg bg-black" />
                )}
                {v.error && <p className="text-xs text-rose-400">{v.error}</p>}
                {v.caption && (
                  <div className="flex items-start gap-2 rounded-lg bg-white/[0.03] p-2">
                    <Captions className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <p className="flex-1 whitespace-pre-wrap text-xs">{v.caption}</p>
                    <button
                      type="button"
                      onClick={() => void copyCaption(v.id, v.caption ?? "")}
                      className="rounded p-1 text-muted-foreground hover:text-foreground"
                      aria-label="Copy caption"
                      title="Copy caption"
                    >
                      {copiedId === v.id ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
