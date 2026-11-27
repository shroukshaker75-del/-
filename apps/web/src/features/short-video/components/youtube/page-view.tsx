"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Clapperboard,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { ErrorNotice } from "@/components/ErrorNotice";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { toErrorDescription, type ErrorDescription } from "@/shared/errors/guidance";
import { getOrgId } from "@/features/workspace/hooks/selection";
import { usePersistentState } from "@/shared/hooks/persistent-state";

// ─── YouTube → Shorts ───────────────────────────────────────────────────────────
// Paste a YouTube link → POST /api/media/video/source { kind: "YOUTUBE" } → the
// source-video worker downloads it with yt-dlp, transcribes (Python Whisper),
// extracts key moments, and cuts 9:16 clips. Those clips flow into the
// Repurpose page (Video to Reels / Content Factory) for captioning and channel
// packs. YouTube account publishing metadata isn't required here — this page is
// purely the ingest side of the repurpose pipeline.

interface VideoSource {
  id: string;
  kind: "UPLOAD" | "YOUTUBE";
  filename: string | null;
  sourceUrl: string | null;
  durationMs: number | null;
  status: string;
  error: string | null;
  createdAt: string;
}

function formatDuration(ms: number | null): string {
  if (!ms || ms <= 0) return "—";
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function statusBadge(status: string) {
  if (status === "COMPLETED")
    return (
      <span className="flex items-center gap-1 rounded bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
        <Check className="h-3 w-3" /> Ready
      </span>
    );
  if (status === "FAILED")
    return (
      <span className="flex items-center gap-1 rounded bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-400">
        <TriangleAlert className="h-3 w-3" /> Failed
      </span>
    );
  return (
    <span className="flex items-center gap-1 rounded bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-400">
      <Loader2 className="h-3 w-3 animate-spin" /> {status.toLowerCase()}
    </span>
  );
}

function isProcessing(status: string): boolean {
  return status !== "COMPLETED" && status !== "FAILED";
}

export default function YoutubeIngestPage() {
  const [today] = useState(() => new Date());
  // The pasted link + status note persist so a refresh never wipes them.
  // Ingested sources persist server-side and reload via loadSources.
  const [url, setUrl] = usePersistentState("youtube-ingest:url", "");
  const [ingesting, setIngesting] = useState(false);
  const [error, setError] = useState<ErrorDescription | null>(null);
  const [note, setNote] = usePersistentState<string | null>(
    "youtube-ingest:note",
    null,
  );
  const [sources, setSources] = useState<VideoSource[]>([]);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadSources = useCallback(async () => {
    try {
      const res = await fetch("/api/media/video/source", {
        headers: { "x-organization-id": getOrgId() },
      });
      if (!res.ok) return;
      const body = (await res.json()) as { sources?: VideoSource[] };
      const youtube = (body.sources ?? []).filter((s) => s.kind === "YOUTUBE");
      setSources(youtube);
      return youtube.some((s) => isProcessing(s.status));
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    void loadSources();
  }, [loadSources]);

  // Poll while any YouTube source is still being processed.
  const busy = sources.some((s) => isProcessing(s.status));
  useEffect(() => {
    if (!busy) return;
    pollRef.current = setTimeout(() => {
      void loadSources();
    }, 4000);
    return () => {
      if (pollRef.current) clearTimeout(pollRef.current);
    };
  }, [busy, sources, loadSources]);

  const ingest = async () => {
    if (!url.trim() || ingesting) return;
    setIngesting(true);
    setError(null);
    setNote(null);
    try {
      const res = await fetch("/api/media/video/source", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({ kind: "YOUTUBE", url: url.trim() }),
      });
      const body = (await res.json()) as { error?: string; message?: string; sourceVideoId?: string };
      if (!res.ok) {
        setError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Could not queue the YouTube source." }));
        return;
      }
      const host = (() => {
        try {
          return new URL(url.trim()).hostname;
        } catch {
          return "";
        }
      })();
      setNote(`Queued for download${host ? ` (${host})` : ""} — yt-dlp + transcription run in the background.`);
      setUrl("");
      await loadSources();
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not reach the video agent." }));
    } finally {
      setIngesting(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="YouTube to Shorts"
        description="Paste any YouTube link — it downloads, transcribes, and cuts 9:16 clips for repurposing."
      />

      <Card data-tour="media-video-youtube-ingest-a-video">
        <CardHeader>
          <CardTitle className="text-sm font-semibold">Ingest a video</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void ingest();
              }}
              placeholder="https://www.youtube.com/watch?v=… or https://youtu.be/…"
              aria-label="YouTube link"
              className="flex-1"
            />
            <Button onClick={() => void ingest()} disabled={ingesting || !url.trim()} className="sm:w-40">
              {ingesting ? <Loader2 className="animate-spin" /> : <Download />}
              {ingesting ? "Queuing…" : "Download video"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            <ExternalLink className="mr-1 inline h-3 w-3" />
            Only youtube.com / youtu.be links are accepted. Once the download + transcription finish, open the
            clips under{" "}
            <Link href="/media/video/repurpose" className="text-primary hover:underline">
              Repurpose → Video to Reels
            </Link>{" "}
            to cut, caption, and build a channel pack.
          </p>
          {note && (
            <p className="flex items-center gap-2 rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
              <Check className="h-4 w-4" /> {note}
            </p>
          )}
          {error && <ErrorNotice error={error} onRetry={() => void ingest()} />}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between text-sm font-semibold">
            <span>YouTube sources</span>
            <Button variant="outline" size="sm" onClick={() => void loadSources()} disabled={busy || ingesting}>
              <RefreshCw className={busy ? "animate-spin" : ""} /> Refresh
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {sources.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              No YouTube sources yet — paste a link above and it will appear here as it processes.
            </p>
          ) : (
            sources.map((s) => (
              <div
                key={s.id}
                className="flex flex-col gap-2 rounded-lg border border-white/5 bg-white/[0.02] p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <Clapperboard className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="truncate text-sm font-medium">
                      {s.filename ?? (s.sourceUrl ? new URL(s.sourceUrl).hostname : "YouTube video")}
                    </span>
                    {statusBadge(s.status)}
                  </div>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {s.sourceUrl ?? s.id} · {formatDuration(s.durationMs)} · added{" "}
                    {new Date(s.createdAt).toLocaleDateString()}
                  </p>
                  {s.error && <p className="truncate text-[11px] text-rose-400">{s.error}</p>}
                </div>
                {s.status === "COMPLETED" && (
                  <Link href="/media/video/repurpose">
                    <Button variant="outline" size="sm" className="shrink-0">
                      Continue → Video to Reels
                    </Button>
                  </Link>
                )}
              </div>
            ))
          )}
          {busy && (
            <p className="flex items-center gap-2 pt-1 text-[11px] text-amber-400">
              <Loader2 className="h-3 w-3 animate-spin" /> Processing — this page refreshes automatically.
            </p>
          )}
        </CardContent>
      </Card>

      <p className="text-right text-[11px] text-muted-foreground">Ingested today: {today.toLocaleDateString()}</p>
    </div>
  );
}