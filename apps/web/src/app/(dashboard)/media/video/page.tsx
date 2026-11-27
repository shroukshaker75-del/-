"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Download,
  Facebook,
  Instagram,
  Loader2,
  Music2,
  Sparkles,
  Send,
  Trash2,
  Youtube,
} from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { VideoLightbox, VideoThumb } from "@/components/VideoLightbox";
import { getOrgId } from "@/lib/org-client";
import {
  clearStored,
  readStoredJSON,
  usePersistentState,
  writeStoredJSON,
} from "@/lib/persistent-state";
import { AGNES_ASPECT_PRESETS } from "@/lib/agnes-video";
import {
  VIDEO_TYPES,
  VIDEO_TYPE_GUIDANCE,
  VIDEO_TYPE_LABELS,
} from "@ai-marketing-os/domain/client";
import {
  CaptionsSettings,
  captionsBurnStyle,
  type CaptionsSettingsValue,
} from "@/components/CaptionsSettings";
import { ReferenceImagePicker } from "@/components/ReferenceImagePicker";

// ─── Video Studio ────────────────────────────────────────────────────────────
// Minutes-long platform videos from a text prompt. The platform is chosen
// BEFORE creation and drives the shape: YouTube / Facebook render 16:9
// landscape, TikTok / Instagram render 9:16 vertical. Gemini plans chapters,
// Pexels footage + neural voiceover + burned-in captions are rendered per
// chapter with ffmpeg, then concatenated. Rendering takes minutes: POST
// answers 202 with a PENDING row and this page polls every 5s until the
// player is ready. (Shorts live in Reels Studio — this studio is long-form.)

type Platform = "youtube" | "facebook" | "tiktok" | "instagram";

const PLATFORMS: { id: Platform; label: string; aspect: string }[] = [
  { id: "youtube", label: "YouTube", aspect: "16:9" },
  { id: "facebook", label: "Facebook", aspect: "16:9" },
  { id: "tiktok", label: "TikTok", aspect: "9:16" },
  { id: "instagram", label: "Instagram", aspect: "9:16" },
];

function PlatformIcon({
  platform,
  className,
}: {
  platform: string;
  className?: string;
}) {
  switch (platform) {
    case "youtube":
      return <Youtube className={className} />;
    case "facebook":
      return <Facebook className={className} />;
    case "instagram":
      return <Instagram className={className} />;
    case "tiktok":
      return <Music2 className={className} />;
    default:
      return <Sparkles className={className} />;
  }
}

function platformLabel(platform: string): string {
  return PLATFORMS.find((p) => p.id === platform)?.label ?? platform;
}

function videoTypeLabel(videoType: string): string {
  return VIDEO_TYPE_LABELS[videoType as keyof typeof VIDEO_TYPE_LABELS] ?? videoType;
}

const VIDEOS_CACHE_PREFIX = "video-studio:videos-cache:v2:";
const PENDING_INTENT_KEY = "video-studio:pending-intent";

function videosCacheKey(): string {
  try {
    return `${VIDEOS_CACHE_PREFIX}${getOrgId()}`;
  } catch {
    return `${VIDEOS_CACHE_PREFIX}default`;
  }
}

interface PendingIntent {
  kind: "youtube" | "agnes";
  startedAt: number;
  payload: Record<string, unknown>;
}

function readIntent(): PendingIntent | null {
  const v = readStoredJSON<PendingIntent | null>(PENDING_INTENT_KEY, null);
  if (!v || typeof v !== "object") return null;
  if (typeof v.startedAt !== "number") return null;
  // Stale intents (older than 10 min) are abandoned POST attempts, not live work.
  if (Date.now() - v.startedAt > 10 * 60 * 1000) {
    clearStored(PENDING_INTENT_KEY);
    return null;
  }
  return v;
}

interface VideoChapter {
  title: string;
  startSeconds: number;
  durationSeconds: number;
  pexelsUrl?: string;
  videographer?: string;
}

interface VideoRow {
  id: string;
  status: "PENDING" | "COMPLETED" | "FAILED";
  url: string | null;
  prompt: string | null;
  error: string | null;
  createdAt: string;
  meta: Record<string, unknown> | null;
}

// Maximum time a video can stay in PENDING before we surface a local hint
// (55 minutes). This sits above the server's Agnes cap (50 min) and below the
// server sweep (60 min), so the server remains the source of truth — the
// client never pre-empts a still-running job with a fake error.
// NOTE: neither engine on this page uses Veo — sources are "agnes" (Agnes AI)
// and "youtube-ai" (Pexels + ffmpeg). Timeout hints must stay source-aware
// and never mention Veo.
const PENDING_TIMEOUT_MS = 55 * 60 * 1000;

function formatStamp(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export default function VideoStudioPage() {
  // Draft inputs persist in localStorage so a refresh never wipes what the
  // user typed. Result rows persist server-side (GET) + a local cache below,
  // so a refresh never wipes the library either.
  const [prompt, setPrompt] = usePersistentState("video-studio:prompt", "");
  const [platform, setPlatform] =
    usePersistentState<Platform>("video-studio:platform", "youtube");
  const [videoType, setVideoType] = usePersistentState<string>(
    "video-studio:videoType",
    VIDEO_TYPES[0],
  );
  const [targetMinutes, setTargetMinutes] = usePersistentState(
    "video-studio:targetMinutes",
    "2",
  );
  const [agnesPrompt, setAgnesPrompt] = usePersistentState(
    "video-studio:agnesPrompt",
    "",
  );
  const [agnesVideoType, setAgnesVideoType] = usePersistentState<string>(
    "video-studio:agnesVideoType",
    VIDEO_TYPES[0],
  );
  const [agnesAspect, setAgnesAspect] = usePersistentState(
    "video-studio:agnesAspect",
    "16:9",
  );
  const [agnesSeconds, setAgnesSeconds] = usePersistentState(
    "video-studio:agnesSeconds",
    "60",
  );
  const [agnesFrameRate, setAgnesFrameRate] = usePersistentState(
    "video-studio:agnesFrameRate",
    "24",
  );
  const [agnesImage, setAgnesImage] = usePersistentState(
    "video-studio:agnesImage",
    "",
  );
  const [agnesCaptions, setAgnesCaptions] =
    usePersistentState<CaptionsSettingsValue>("video-studio:agnesCaptions", {
      enabled: true,
    });
  const [videos, setVideos] = useState<VideoRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = usePersistentState<string | null>(
    "video-studio:error",
    null,
  );
  const [agnesLoading, setAgnesLoading] = useState(false);
  const [agnesError, setAgnesError] = usePersistentState<string | null>(
    "video-studio:agnesError",
    null,
  );
  const [latestId, setLatestId] = usePersistentState<string | null>(
    "video-studio:latestId",
    null,
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [openId, setOpenId] = usePersistentState<string | null>(
    "video-studio:openId",
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<VideoRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Publish-to-Social modal state
  const [publishRow, setPublishRow] = useState<VideoRow | null>(null);
  const [publishMode, setPublishMode] = useState<"auto" | "manual">("auto");
  const [publishCaption, setPublishCaption] = useState("");
  const [publishHashtags, setPublishHashtags] = useState("");
  const [publishPlatforms, setPublishPlatforms] = useState<Set<string>>(
    new Set(["TikTok", "Instagram", "YouTube"]),
  );
  const [publishing, setPublishing] = useState(false);
  const [publishNote, setPublishNote] = useState<string | null>(null);
  // Shown once when the previous POST was killed by a refresh mid-flight.
  const [recoveredNote, setRecoveredNote] = useState<string | null>(null);
  const latestRef = useRef<HTMLDivElement>(null);
  // Remember which video we already auto-scrolled to — otherwise every
  // 5s library refresh re-runs the scrollIntoView below and traps the
  // user at the player (they can never scroll away).
  const scrolledToIdRef = useRef<string | null>(null);

  const loadVideos = useCallback(async () => {
    try {
      const res = await fetch("/api/media/video/youtube", {
        headers: { "x-organization-id": getOrgId() },
      });
      if (res.ok) {
        const body = (await res.json()) as { videos?: VideoRow[] };
        const rows = body.videos ?? [];
        setVideos(rows);
        // Stale-while-revalidate cache: if the next mount's GET fails
        // (offline, 500), the library still renders instead of going blank.
        writeStoredJSON(videosCacheKey(), rows);
        return rows;
      }
    } catch {
      // Listing is best-effort — the cached rows stay on screen.
    }
    return null;
  }, []);

  useEffect(() => {
    // Paint the cached library instantly, then revalidate from the server.
    // This is what keeps the page populated across a refresh even when the
    // first GET is slow or fails.
    const cached = readStoredJSON<VideoRow[]>(videosCacheKey(), []);
    if (Array.isArray(cached) && cached.length > 0) setVideos(cached);
    void (async () => {
      const rows = await loadVideos();
      // A refresh during POST can lose the 202 response even though the row
      // was created. Adopt any very recent PENDING row as ours instead of
      // leaving the user with nothing.
      const intent = readIntent();
      if (!intent) return;
      const list = rows ?? readStoredJSON<VideoRow[]>(videosCacheKey(), []);
      const recent = list.find(
        (v) =>
          v.status === "PENDING" &&
          Date.now() - new Date(v.createdAt).getTime() <
            10 * 60 * 1000,
      );
      if (recent) {
        setLatestId(recent.id);
        setRecoveredNote(
          "Recovered after refresh — your video kept rendering and is listed below.",
        );
        clearStored(PENDING_INTENT_KEY);
      } else {
        // The POST never reached the server: restore the exact text so one
        // click retries instead of retyping.
        const p = intent.payload;
        if (
          intent.kind === "agnes" &&
          typeof p["prompt"] === "string" &&
          p["prompt"]
        ) {
          setAgnesPrompt(p["prompt"] as string);
        } else if (
          typeof p["prompt"] === "string" &&
          p["prompt"] &&
          prompt.trim().length === 0
        ) {
          setPrompt(p["prompt"] as string);
        }
        setRecoveredNote(
          "The last Generate was interrupted by the refresh before it reached the server — your text is restored above, press Generate to retry.",
        );
        clearStored(PENDING_INTENT_KEY);
      }
    })();
  }, [loadVideos]); // eslint-disable-line react-hooks/exhaustive-deps

  // Poll while any video is still rendering. The interval is keyed on a
  // boolean (not the array) so a single failed fetch can't kill polling, and
  // focus/online events trigger an immediate catch-up after sleep/offline.
  const hasPending = videos.some((v) => v.status === "PENDING");

  // Long-running PENDING rows get a source-aware hint under the spinner.
  // Display-only: the row stays PENDING so polling continues and the server
  // remains the source of truth (no fake FAILED, no cache poisoning).
  const [slowIds, setSlowIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    const now = Date.now();
    const slow = videos.filter(
      (v) =>
        v.status === "PENDING" &&
        now - new Date(v.createdAt).getTime() > PENDING_TIMEOUT_MS,
    );
    if (slow.length === 0) return;
    setSlowIds((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const v of slow) {
        if (!next.has(v.id)) {
          next.add(v.id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [videos]);

  useEffect(() => {
    if (!hasPending) return;
    const timer = setInterval(() => {
      void loadVideos();
    }, 5000);
    const catchUp = () => {
      void loadVideos();
    };
    window.addEventListener("focus", catchUp);
    window.addEventListener("online", catchUp);
    document.addEventListener("visibilitychange", catchUp);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", catchUp);
      window.removeEventListener("online", catchUp);
      document.removeEventListener("visibilitychange", catchUp);
    };
  }, [hasPending, loadVideos]);

  // Slow-job hints are display-only; the timeout effect above owns them.
  // (No checkPendingTimeouts — a local fake FAILED used to kill polling and
  // poison the cache with a stale Veo message.)

  // Warn only while the start-request itself is in flight. Background renders
  // are safe to leave — no dialog for those.
  useEffect(() => {
    if (!loading && !agnesLoading) return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [loading, agnesLoading]);

  useEffect(() => {
    if (!latestId || scrolledToIdRef.current === latestId) return;
    if (!videos.some((v) => v.id === latestId)) return;
    scrolledToIdRef.current = latestId;
    latestRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  }, [latestId, videos]);

  const generate = async () => {
    setLoading(true);
    setError(null);
    setRecoveredNote(null);
    // Journal the intent BEFORE the network call: if the user refreshes
    // mid-POST, the mount effect can adopt the created row or restore the
    // text for a one-click retry.
    const payload = {
      prompt,
      platform,
      videoType,
      targetMinutes: Number(targetMinutes),
    };
    writeStoredJSON(PENDING_INTENT_KEY, {
      kind: "youtube",
      startedAt: Date.now(),
      payload,
    } satisfies PendingIntent);
    try {
      const res = await fetch("/api/media/video/youtube", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-organization-id": getOrgId(),
        },
        body: JSON.stringify(payload),
      });
      const body = (await res.json()) as {
        error?: string;
        message?: string;
        assetId?: string;
      };
      if (!res.ok && res.status !== 202) {
        setError(body.message ?? body.error ?? "Could not start the video.");
        clearStored(PENDING_INTENT_KEY);
        return;
      }
      clearStored(PENDING_INTENT_KEY);
      setPrompt("");
      setLatestId(body.assetId ?? null);
      await loadVideos();
    } catch {
      setError("Could not reach the video generator.");
      clearStored(PENDING_INTENT_KEY);
    } finally {
      setLoading(false);
    }
  };

  const generateAgnes = async () => {
    setAgnesLoading(true);
    setAgnesError(null);
    setRecoveredNote(null);
    const payload = {
      prompt: agnesPrompt,
      aspectRatio: agnesAspect,
      videoType: agnesVideoType,
      targetSeconds: Number(agnesSeconds),
      frameRate: Number(agnesFrameRate),
      image: agnesImage.trim() || undefined,
      captions: agnesCaptions.enabled,
      ...(agnesCaptions.enabled ? { captionStyle: captionsBurnStyle(agnesCaptions) } : {}),
    };
    writeStoredJSON(PENDING_INTENT_KEY, {
      kind: "agnes",
      startedAt: Date.now(),
      payload,
    } satisfies PendingIntent);
    try {
      const res = await fetch("/api/media/video/agnes", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-organization-id": getOrgId(),
        },
        body: JSON.stringify(payload),
      });
      const body = (await res.json()) as {
        error?: string;
        message?: string;
        assetId?: string;
      };
      if (!res.ok && res.status !== 202) {
        setAgnesError(
          body.message ?? body.error ?? "Could not start the video.",
        );
        clearStored(PENDING_INTENT_KEY);
        return;
      }
      clearStored(PENDING_INTENT_KEY);
      setAgnesPrompt("");
      setAgnesImage("");
      setLatestId(body.assetId ?? null);
      await loadVideos();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[generateAgnes] fetch failed:", message);
      // Show the actual error (network, timeout, etc.) instead of generic message
      setAgnesError(`Could not reach Agnes: ${message.slice(0, 200)}`);
      clearStored(PENDING_INTENT_KEY);
    } finally {
      setAgnesLoading(false);
    }
  };

  const deleteVideo = async (id: string) => {
    const row = videos.find((v) => v.id === id) ?? null;
    setDeleteTarget(row);
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    const id = deleteTarget.id;
    setDeleting(true);
    try {
      const res = await fetch(`/api/media/video/${id}`, {
        method: "DELETE",
        headers: { "x-organization-id": getOrgId() },
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string; message?: string };
        setError(body.message ?? body.error ?? "Could not delete this video.");
        return;
      }
      setVideos((prev) => prev.filter((v) => v.id !== id));
      setOpenId((current) => (current === id ? null : current));
      setDeleteTarget(null);
    } catch {
      setError("Could not delete this video.");
    } finally {
      setDeleting(false);
    }
  };

  const openPublish = (row: VideoRow) => {
    setPublishRow(row);
    setPublishMode("auto");
    setPublishCaption("");
    setPublishHashtags("");
    setPublishPlatforms(new Set(["TikTok", "Instagram", "YouTube"]));
    setPublishing(false);
    setPublishNote(null);
  };

  const closePublish = () => {
    if (publishing) return;
    setPublishRow(null);
    setPublishNote(null);
  };

  const togglePublishPlatform = (p: string) => {
    setPublishPlatforms((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  };

  const publishVideo = async () => {
    if (!publishRow || publishing) return;
    if (publishPlatforms.size === 0) {
      setPublishNote("Pick at least one destination platform.");
      return;
    }
    setPublishing(true);
    setPublishNote(null);
    try {
      const res = await fetch(`/api/media/video/${publishRow.id}/dispatch`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-organization-id": getOrgId(),
        },
        body: JSON.stringify({
          platforms: Array.from(publishPlatforms),
          caption: publishMode === "manual" ? publishCaption.trim() : undefined,
          hashtags:
            publishMode === "manual"
              ? publishHashtags
                  .trim()
                  .split(/[,#]/g)
                  .map((t) => t.trim())
                  .filter(Boolean)
              : undefined,
        }),
      });
      const body = (await res.json()) as {
        message?: string;
        error?: string;
        dispatched?: unknown[];
      };
      if (!res.ok) {
        setPublishNote(body.message ?? body.error ?? "Could not dispatch.");
        return;
      }
      setPublishNote(body.message ?? "Scheduled.");
      setTimeout(() => setPublishRow(null), 1500);
    } catch {
      setPublishNote("Could not reach the dispatcher.");
    } finally {
      setPublishing(false);
    }
  };
  
  const copyPack = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(
        () => setCopiedId((current) => (current === id ? null : current)),
        2000,
      );
    } catch {
      // Clipboard unavailable — the text is still visible to copy manually.
    }
  };

  const pendingCount = videos.filter((v) => v.status === "PENDING").length;
  const openVideo = openId
    ? (videos.find((v) => v.id === openId) ?? null)
    : null;
  const openMeta = (openVideo?.meta ?? {}) as Record<string, unknown>;
  const openTitle =
    typeof openMeta.videoTitle === "string"
      ? openMeta.videoTitle
      : (openVideo?.prompt ?? "Untitled video");
  const openVertical = openMeta.aspectRatio === "9:16";
  const openDescription =
    typeof openMeta.description === "string" ? openMeta.description : null;
  const openHashtags = Array.isArray(openMeta.hashtags)
    ? (openMeta.hashtags as unknown[]).filter(
        (t): t is string => typeof t === "string",
      )
    : [];
  const openChapters = Array.isArray(openMeta.chapters)
    ? (openMeta.chapters as VideoChapter[]).filter(
        (c) => c && typeof c.title === "string",
      )
    : [];
  const openPackText = openVideo
    ? [
        openTitle,
        openDescription ?? "",
        openHashtags.length > 0
          ? openHashtags.map((t) => `#${t}`).join(" ")
          : "",
        openChapters.length > 0
          ? `\nChapters:\n${openChapters.map((c) => `${formatStamp(c.startSeconds)} ${c.title}`).join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n")
    : "";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Video Studio"
        description="Minutes-long videos from a sentence: pick the video style + destination platform, then Gemini writes chapter scripts, Pexels supplies footage, and ffmpeg renders voiceover + captions. Renders in the background — the player appears when done."
      />

      {recoveredNote && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          <span>{recoveredNote}</span>
          <button
            type="button"
            onClick={() => setRecoveredNote(null)}
            className="shrink-0 underline hover:text-amber-100"
            aria-label="Dismiss recovery notice"
          >
            Dismiss
          </button>
        </div>
      )}

      <Card>
        <CardContent className="flex flex-col gap-3 p-4">
          <p className="text-sm font-medium">Generate a video</p>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            Video style · shapes script, pacing + footage
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {VIDEO_TYPES.map((t) => (
              <Button
                key={t}
                variant={videoType === t ? "default" : "outline"}
                onClick={() => setVideoType(t)}
                className="justify-start"
                title={VIDEO_TYPE_GUIDANCE[t]}
              >
                <span className="min-w-0 flex-1 truncate text-left">
                  {VIDEO_TYPE_LABELS[t]}
                </span>
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {VIDEO_TYPE_GUIDANCE[videoType as keyof typeof VIDEO_TYPE_GUIDANCE]}
          </p>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            Platform · shapes aspect + title style
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {PLATFORMS.map((p) => (
              <Button
                key={p.id}
                variant={platform === p.id ? "default" : "outline"}
                onClick={() => setPlatform(p.id)}
                className="justify-start"
              >
                <PlatformIcon platform={p.id} />
                <span className="min-w-0 flex-1 truncate text-left">
                  {p.label}
                </span>
                <span className="shrink-0 text-[10px] opacity-60">
                  {p.aspect}
                </span>
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {platform === "youtube" || platform === "facebook"
              ? "Widescreen 16:9 video with a full title + description, ready to upload."
              : "Vertical 9:16 video with a hook-first caption, ready for the short feed."}{" "}
            Needs PEXELS_API_KEY for footage (+ GEMINI_API_KEY for AI chapter
            scripts).
          </p>
          <Textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder='e.g. "5-minute beginner guide to pour-over coffee: gear, grind size, technique, recipes"'
            aria-label="Video prompt"
            rows={3}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={targetMinutes}
              onChange={(e) => setTargetMinutes(e.target.value)}
              aria-label="Target length"
              className="w-40"
            >
              {["1", "2", "3", "5"].map((m) => (
                <option key={m} value={m}>
                  ~{m} minute{m === "1" ? "" : "s"}
                </option>
              ))}
            </Select>
            <Button
              onClick={() => void generate()}
              disabled={loading || prompt.trim().length < 10}
            >
              {loading ? (
                <>
                  <Loader2 className="animate-spin" />
                  Starting…
                </>
              ) : (
                <>
                  <PlatformIcon platform={platform} />
                  Generate for {platformLabel(platform)}
                </>
              )}
            </Button>
            {pendingCount > 0 && (
              <span className="inline-flex items-center gap-1.5 text-xs text-amber-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {pendingCount} rendering…
              </span>
            )}
          </div>
          {error && <p className="text-xs text-rose-400">{error}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-col gap-3 p-4">
          <p className="text-sm font-medium">Generate with Agnes AI</p>
          <p className="text-xs text-muted-foreground">
            Second generator: Agnes renders a real AI video from your text (or a
            reference image) on its free tier — no Pexels or ffmpeg needed.
            Submit the job here and it polls in the background until the .mp4
            lands in the library. Needs AGNES_API_KEY (free at
            platform.agnes-ai.com).
          </p>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            Video style · baked into the Agnes brief
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {VIDEO_TYPES.map((t) => (
              <Button
                key={t}
                variant={agnesVideoType === t ? "default" : "outline"}
                onClick={() => setAgnesVideoType(t)}
                className="justify-start"
                title={VIDEO_TYPE_GUIDANCE[t]}
              >
                <span className="min-w-0 flex-1 truncate text-left">
                  {VIDEO_TYPE_LABELS[t]}
                </span>
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {VIDEO_TYPE_GUIDANCE[agnesVideoType as keyof typeof VIDEO_TYPE_GUIDANCE]}
          </p>
          <Textarea
            value={agnesPrompt}
            onChange={(e) => setAgnesPrompt(e.target.value)}
            placeholder="e.g. a cinematic rocket launching into space, dramatic lighting"
            aria-label="Agnes prompt"
            rows={3}
          />
          <div className="grid grid-cols-3 gap-2 sm:max-w-md">
            {AGNES_ASPECT_PRESETS.map((p) => (
              <Button
                key={p.id}
                variant={agnesAspect === p.id ? "default" : "outline"}
                onClick={() => setAgnesAspect(p.id)}
                className="justify-start"
              >
                <Sparkles />
                <span className="min-w-0 flex-1 truncate text-left">
                  {p.label}
                </span>
                <span className="shrink-0 text-[10px] opacity-60">
                  {p.width}×{p.height}
                </span>
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={agnesSeconds}
              onChange={(e) => setAgnesSeconds(e.target.value)}
              aria-label="Video length"
              className="w-40"
            >
              {[
                { v: "10", label: "10 sec" },
                { v: "20", label: "20 sec" },
                { v: "30", label: "30 sec" },
                { v: "40", label: "40 sec" },
                { v: "60", label: "1 min" },
                { v: "120", label: "2 min" },
                { v: "180", label: "3 min" },
                { v: "240", label: "4 min" },
                { v: "300", label: "5 min" },
              ].map((o) => (
                <option key={o.v} value={o.v}>
                  {o.label}
                </option>
              ))}
            </Select>
            <Select
              value={agnesFrameRate}
              onChange={(e) => setAgnesFrameRate(e.target.value)}
              aria-label="Frame rate"
              className="w-28"
            >
              {["16", "24", "30"].map((f) => (
                <option key={f} value={f}>
                  {f} fps
                </option>
              ))}
            </Select>
            <Button
              onClick={() => void generateAgnes()}
              disabled={agnesLoading || agnesPrompt.trim().length < 10}
            >
              {agnesLoading ? (
                <>
                  <Loader2 className="animate-spin" />
                  Starting Agnes…
                </>
              ) : (
                <>
                  <Sparkles />
                  Generate with Agnes
                </>
              )}
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Your prompt is systematically enriched with generation directives
            (same-language text, brand voice, cinematic quality) before being sent to
            Agnes for the full length. The engine probes what it actually
            returns and tops up the gap with fresh generated takes (±10s
            variance) until it hits your target — then stitches them into one
            clip. Start from an image from your Library, an uploaded product
            photo, or a public URL (local images are inlined automatically, so
            it works even in local dev). Subtitles are generated for you and
            burned once on the final video.
          </p>
          <ReferenceImagePicker value={agnesImage} onChange={setAgnesImage} />
          <CaptionsSettings value={agnesCaptions} onChange={setAgnesCaptions} />
          {agnesError && <p className="text-xs text-rose-400">{agnesError}</p>}
        </CardContent>
      </Card>

      {videos.length > 0 && (
        <div>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-[0.14em] text-muted-foreground" data-tour="media-video-video-library">
            Video library · {videos.length}
          </h2>
          <div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {videos.map((video) => {
              const isLatest = video.id === latestId;
              const meta = (video.meta ?? {}) as Record<string, unknown>;
              const videoTitle =
                typeof meta.videoTitle === "string" ? meta.videoTitle : null;
              const duration =
                typeof meta.durationSeconds === "number"
                  ? meta.durationSeconds
                  : null;
              const itemPlatform =
                typeof meta.platform === "string" ? meta.platform : "youtube";
              const isAgnes = meta.source === "agnes";
              const vertical = meta.aspectRatio === "9:16";
              const playable = video.status === "COMPLETED" && video.url;
              return (
                <div
                  key={video.id}
                  ref={isLatest ? latestRef : undefined}
                  className={`group flex flex-col gap-2 overflow-hidden rounded-xl border bg-card p-2.5 transition-shadow hover:shadow-lg ${isLatest ? "border-primary/60 shadow-[0_0_24px_-8px_var(--primary)]" : "border-border"}`}
                >
                  {playable && video.url ? (
                    <VideoThumb
                      url={video.url}
                      vertical={vertical}
                      duration={
                        duration !== null ? formatStamp(duration) : null
                      }
                      title={videoTitle ?? video.prompt ?? "Untitled video"}
                      onOpen={() => setOpenId(video.id)}
                      badge={
                        isLatest ? (
                          <span className="absolute left-1.5 top-1.5 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary-foreground">
                            New
                          </span>
                        ) : undefined
                      }
                    />
                  ) : video.status === "FAILED" ? (
                    <div className="flex aspect-video w-full items-center justify-center rounded-lg bg-black p-3 text-center text-xs text-rose-400">
                      {video.error ?? "Render failed."}
                    </div>
                  ) : (
                    <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-lg bg-white/[0.03] p-3 text-center text-xs text-muted-foreground">
                      <Loader2 className="h-5 w-5 animate-spin text-amber-400" />
                      Rendering…
                      {slowIds.has(video.id) && (
                        <p className="max-w-full text-[11px] leading-snug text-amber-200/90">
                          {isAgnes
                            ? "Taking longer than ~55 min — Agnes free tier is often queue-full when busy. Still polling; the exact server error will appear here when it settles. Tip: 10s targets need 1 take and clear fastest."
                            : "Taking longer than ~55 min — still polling the server. The exact cause will appear here when it settles."}
                        </p>
                      )}
                    </div>
                  )}
                  <div className="flex flex-col gap-1 px-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {isAgnes ? (
                          <>
                            <Sparkles className="h-3 w-3" />
                            Agnes AI
                          </>
                        ) : (
                          <>
                            <PlatformIcon
                              platform={itemPlatform}
                              className="h-3 w-3"
                            />
                            {platformLabel(itemPlatform)}
                          </>
                        )}
                      </span>
                      {typeof meta.videoType === "string" && meta.videoType && (
                        <span
                          className="inline-flex shrink-0 items-center rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary"
                          title={typeof meta.videoType === "string" ? (VIDEO_TYPE_GUIDANCE[meta.videoType as keyof typeof VIDEO_TYPE_GUIDANCE] ?? "") : ""}
                        >
                          {videoTypeLabel(meta.videoType)}
                        </span>
                      )}
                      <span className="min-w-0 flex-1" />
                      {video.status === "COMPLETED" && (
                        <button
                          type="button"
                          aria-label={`Post ${videoTitle ?? video.prompt ?? "video"} to social media`}
                          onClick={(e) => {
                            e.stopPropagation();
                            openPublish(video);
                          }}
                          className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:text-primary"
                          title="Post to social"
                        >
                          <Send className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {video.status !== "PENDING" && (
                        <button
                          type="button"
                          aria-label={`Delete ${videoTitle ?? video.prompt ?? "video"}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void deleteVideo(video.id);
                          }}
                          className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:text-rose-400"
                          title="Delete from library"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <span className="shrink-0 text-[10px] text-muted-foreground">
                        {new Date(video.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                    <p className="line-clamp-2 text-xs font-medium leading-snug text-foreground">
                      {videoTitle ?? video.prompt ?? "Untitled video"}
                    </p>
                    {typeof meta.voiceFailed === "string" && meta.voiceFailed && (
                      <p
                        className="text-[10px] leading-snug text-amber-400"
                        title={meta.voiceFailed}
                      >
                        Silent — voiceover was unavailable, retry later for narration.
                      </p>
                    )}
                    {isAgnes && typeof meta.takeCount === "number" && (
                      <p className="text-[10px] text-muted-foreground">
                        {typeof meta.targetSeconds === "number"
                          ? `${formatStamp(meta.targetSeconds)} target · `
                          : ""}
                        {meta.takeCount > 1
                          ? `${meta.takeCount} takes stitched`
                          : "single take"}
                        {typeof meta.durationSeconds === "number"
                          ? ` · ${formatStamp(meta.durationSeconds)} total`
                          : ""}
                        {Array.isArray(meta.captions) &&
                        (meta.captions as unknown[]).length > 0
                          ? ` · ${(meta.captions as unknown[]).length} caption lines`
                          : ""}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {openVideo?.url && (
        <VideoLightbox
          url={openVideo.url}
          title={openTitle}
          vertical={openVertical}
          onClose={() => setOpenId(null)}
        >
          <div className="flex flex-col gap-2">
            {typeof openMeta.videoType === "string" && openMeta.videoType && (
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
                {videoTypeLabel(openMeta.videoType)}
              </p>
            )}
            {openMeta.source === "agnes" && (
              <div className="flex flex-col gap-1 rounded-lg bg-white/[0.03] p-2 text-[11px] text-muted-foreground">
                <span>
                  Agnes AI ·{" "}
                  {typeof openMeta.targetSeconds === "number"
                    ? `${formatStamp(openMeta.targetSeconds)} requested`
                    : "freeform"}
                  {typeof openMeta.takeCount === "number"
                    ? ` · ${openMeta.takeCount} take${openMeta.takeCount === 1 ? "" : "s"} stitched`
                    : ""}
                  {typeof openMeta.durationSeconds === "number"
                    ? ` · ${formatStamp(openMeta.durationSeconds)} final`
                    : ""}
                  {Array.isArray(openMeta.captions) &&
                  (openMeta.captions as unknown[]).length > 0
                    ? ` · ${(openMeta.captions as unknown[]).length} captions burned in`
                    : " · no captions"}
                </span>
                {typeof openMeta.captionsText === "string" &&
                  openMeta.captionsText.trim() && (
                    <span className="line-clamp-3 italic">
                      {openMeta.captionsText}
                    </span>
                  )}
              </div>
            )}
            {openDescription && (
              <p className="text-xs leading-snug text-foreground">
                {openDescription}
              </p>
            )}
            {openHashtags.length > 0 && (
              <p className="text-[11px] text-primary">
                {openHashtags.map((t) => `#${t}`).join(" ")}
              </p>
            )}
            {typeof openMeta.voiceFailed === "string" && openMeta.voiceFailed && (
              <p
                className="rounded-lg bg-amber-500/10 p-2 text-[11px] leading-snug text-amber-200"
                title={openMeta.voiceFailed}
              >
                Rendered silent — the voiceover service was unreachable when
                this video was made. Generate again later to get narration.
              </p>
            )}
            {openChapters.length > 0 && (
              <div className="flex flex-col gap-1 rounded-lg bg-white/[0.03] p-2">
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  Chapters · {openChapters.length}
                </p>
                {openChapters.map((c) => (
                  <div
                    key={`${c.startSeconds}-${c.title}`}
                    className="flex items-baseline gap-2 text-xs"
                  >
                    <span className="shrink-0 font-mono text-primary">
                      {formatStamp(c.startSeconds)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-foreground">
                      {c.title}
                    </span>
                  </div>
                ))}
              </div>
            )}
            <div className="flex items-center gap-3 text-[11px]">
              {openPackText.trim() && (
                <button
                  type="button"
                  onClick={() => void copyPack(openVideo.id, openPackText)}
                  className="inline-flex items-center gap-1 font-medium text-foreground underline hover:text-primary"
                >
                  {copiedId === openVideo.id ? (
                    <Check className="h-3 w-3" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  {copiedId === openVideo.id ? "Copied!" : "Upload pack"}
                </button>
              )}
              <a
                href={openVideo.url}
                download
                className="inline-flex items-center gap-1 font-medium text-foreground underline hover:text-primary"
              >
                <Download className="h-3 w-3" />
                Download
              </a>
            </div>
          </div>
        </VideoLightbox>
      )}

      {videos.length === 0 && (
        <Card>
          <CardContent className="flex items-center gap-3 p-6 text-sm text-muted-foreground">
            <Sparkles className="h-4 w-4 shrink-0 text-primary" />
            No videos yet — pick a style + platform, describe one above, and it
            will render here in the background.
          </CardContent>
        </Card>
      )}

      {publishRow && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-background/70 backdrop-blur-md"
            onClick={closePublish}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-lg rounded-xl border border-border-strong bg-card p-6 shadow-2xl">
            <div className="flex flex-col gap-4">
              <p className="text-base font-semibold leading-tight">
                Post to social media
              </p>
              <p className="text-sm text-muted-foreground">
                {publishRow.meta && (publishRow.meta as Record<string, unknown>).videoTitle
                  ? String((publishRow.meta as Record<string, unknown>).videoTitle)
                  : publishRow.prompt?.slice(0, 80)}
              </p>
              <div className="flex items-center gap-3">
                <label className="text-xs font-medium text-muted-foreground">
                  Caption mode
                </label>
                <button
                  type="button"
                  onClick={() => setPublishMode("auto")}
                  className={`rounded-full px-3 py-1 text-xs ${
                    publishMode === "auto"
                      ? "bg-primary/15 text-primary"
                      : "bg-white/[0.05] text-muted-foreground"
                  }`}
                >
                  Auto-generate
                </button>
                <button
                  type="button"
                  onClick={() => setPublishMode("manual")}
                  className={`rounded-full px-3 py-1 text-xs ${
                    publishMode === "manual"
                      ? "bg-primary/15 text-primary"
                      : "bg-white/[0.05] text-muted-foreground"
                  }`}
                >
                  Manual
                </button>
              </div>
              {publishMode === "manual" && (
                <div className="flex flex-col gap-2">
                  <Textarea
                    value={publishCaption}
                    onChange={(e) => setPublishCaption(e.target.value)}
                    placeholder="Caption / title for the post"
                    rows={3}
                  />
                  <input
                    type="text"
                    value={publishHashtags}
                    onChange={(e) => setPublishHashtags(e.target.value)}
                    placeholder="Hashtags (comma separated)"
                    className="h-8 rounded-md border border-border bg-background px-2 text-sm"
                  />
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                {["TikTok", "Instagram", "YouTube"].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => togglePublishPlatform(p)}
                    className={`rounded-full px-3 py-1 text-xs ${
                      publishPlatforms.has(p)
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-white/[0.05] text-muted-foreground"
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
              {publishNote && (
                <p className="text-xs text-rose-400">{publishNote}</p>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={closePublish} disabled={publishing}>
                  Cancel
                </Button>
                <Button onClick={() => void publishVideo()} disabled={publishing}>
                  {publishing ? (
                    <>
                      <Loader2 className="animate-spin" />
                      Posting…
                    </>
                  ) : (
                    <>
                      <Send className="h-4 w-4" />
                      Dispatch
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this video?"
        description={`"${(deleteTarget?.prompt ?? "This video").slice(0, 120)}" will be removed from your library along with its file. This can't be undone.`}
        confirmLabel={deleting ? "Deleting…" : "Delete"}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </div>
  );
}
