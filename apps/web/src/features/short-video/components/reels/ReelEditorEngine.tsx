"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Film, ImagePlus, Loader2, Pause, Play, Scissors } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { getOrgId } from "@/features/workspace/hooks/selection";

// ─── ReelEditorEngine — watch-while-you-edit ─────────────────────────────────
// Pattern follows the proven in-browser editors (react-video-trimmer filmstrip
// + trim handles, media-cutter loop-selection preview, Shortify trim/caption/
// export flow, CapCut/TikTok set-duration + safe zones):
//   • live 9:16 preview of the actual reel with the edited caption overlaid
//     TikTok-style (updates as you type),
//   • timeline with playhead scrub + trim-start / trim-end handles,
//   • "play selection" loops just the trimmed range,
//   • "set to playhead" captures the current frame into the trim inputs.
// Trim values stay plain second-strings so the existing saveEdit POST
// (trimStartSeconds / trimEndSeconds / caption / hashtags) works unchanged.

function fmt(t: number): string {
  if (!Number.isFinite(t) || t < 0) return "0:00.0";
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

interface Props {
  reelId: string;
  previewUrl: string;
  /** Bumped by the parent after every save/insert so the video reloads fresh. */
  mediaVersion: number;
  trimStart: string;
  trimEnd: string;
  onTrimStartChange: (v: string) => void;
  onTrimEndChange: (v: string) => void;
  editCaption: string;
  onCaptionChange: (v: string) => void;
  /** The reel's stored (generated) caption — one-click restore target. */
  generatedCaption: string;
  saving: boolean;
  onCancel: () => void;
  onApply: () => void;
  /** Reload gallery + preview after an insert merge. */
  onChanged: () => void;
}

const MAX_INSERT_BYTES = 25 * 1024 * 1024;
const ACCEPTED_INSERT_MIME = ["image/jpeg", "image/png", "image/webp", "video/mp4"];

export function ReelEditorEngine({
  reelId,
  previewUrl,
  mediaVersion,
  trimStart,
  trimEnd,
  onTrimStartChange,
  onTrimEndChange,
  editCaption,
  onCaptionChange,
  generatedCaption,
  saving,
  onCancel,
  onApply,
  onChanged,
}: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [duration, setDuration] = useState(0);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loopSel, setLoopSel] = useState(false);
  const loopSelRef = useRef(false);
  loopSelRef.current = loopSel;
  // Insert-clip state
  const [insertFile, setInsertFile] = useState<File | null>(null);
  const [insertDuration, setInsertDuration] = useState("3");
  const [inserting, setInserting] = useState(false);
  const [insertNote, setInsertNote] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const src = `${previewUrl}${previewUrl.includes("?") ? "&" : "?"}v=${mediaVersion}`;

  const start = Number(trimStart);
  const startSec = Number.isFinite(start) && start >= 0 ? start : 0;
  const endParsed = trimEnd.trim() === "" ? NaN : Number(trimEnd);
  const endSec = Number.isFinite(endParsed) && endParsed > 0 ? endParsed : duration || 0;
  const effEnd = endSec > startSec ? endSec : duration || 0;
  const selLen = Math.max(0, effEnd - startSec);

  /** One soundtrack at a time: playing here silences every other preview. */
  const silenceOthers = useCallback(() => {
    const mine = videoRef.current;
    document.querySelectorAll("video").forEach((v) => {
      if (v !== mine && !v.paused) v.pause();
    });
  }, []);

  const seek = useCallback((t: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min(duration || t, t));
    setPlayhead(v.currentTime);
  }, [duration]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      // Ended (or parked at the last frame) → restart from the selection,
      // otherwise Play looks dead after a full watch-through.
      if (v.ended || (duration > 0 && v.currentTime >= duration - 0.15)) {
        v.currentTime = Math.min(startSec, Math.max(0, duration - 0.2));
      }
      silenceOthers();
      v.play()?.catch(() => {});
    } else v.pause();
  }, [duration, startSec, silenceOthers]);

  const playSelection = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = startSec;
    setLoopSel(true);
    silenceOthers();
    v.play()?.catch(() => setLoopSel(false));
  }, [startSec, silenceOthers]);

  const setStartToPlayhead = useCallback(() => {
    onTrimStartChange(playhead.toFixed(1));
    seek(playhead);
  }, [playhead, onTrimStartChange, seek]);

  const setEndToPlayhead = useCallback(() => {
    if (playhead > startSec) onTrimEndChange(playhead.toFixed(1));
  }, [playhead, startSec, onTrimEndChange]);

  const onPickFile = useCallback((f: File | null) => {
    setInsertNote(null);
    if (!f) {
      setInsertFile(null);
      return;
    }
    const okMime =
      ACCEPTED_INSERT_MIME.includes(f.type) ||
      /\.(mp4|mov|m4v|jpe?g|png|webp)$/i.test(f.name);
    if (!okMime) {
      setInsertNote("That file type won't work — use MP4 video or JPG/PNG/WebP image.");
      return;
    }
    if (f.size > MAX_INSERT_BYTES) {
      setInsertNote("That file is over 25 MB — pick something smaller.");
      return;
    }
    setInsertFile(f);
  }, []);

  // Insert the uploaded clip right at the current playhead: the reel is cut
  // at that exact frame and the new piece lands between the two halves.
  const doInsert = useCallback(async () => {
    const v = videoRef.current;
    if (!insertFile || !v || inserting) return;
    const at = v.currentTime;
    setInserting(true);
    setInsertNote(null);
    try {
      const fd = new FormData();
      fd.append("file", insertFile);
      fd.append("atSeconds", String(at));
      if (insertFile.type.startsWith("image/") || /\.(jpe?g|png|webp)$/i.test(insertFile.name)) {
        fd.append("imageDurationSeconds", insertDuration);
      }
      const res = await fetch(`/api/media/video/ai-shorts/${reelId}/insert`, {
        method: "POST",
        headers: { "x-organization-id": getOrgId() },
        body: fd,
      });
      const body = (await res.json().catch(() => ({}))) as {
        durationSeconds?: number;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setInsertNote(body.message ?? "Insert failed — try again.");
        return;
      }
      setInsertNote(
        `Inserted at ${fmt(at)} — new length ${typeof body.durationSeconds === "number" ? body.durationSeconds.toFixed(1) : "?"}s.`,
      );
      setInsertFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      onTrimStartChange("0");
      onTrimEndChange("");
      onChanged();
    } finally {
      setInserting(false);
    }
  }, [insertFile, inserting, insertDuration, reelId, onTrimStartChange, onTrimEndChange, onChanged]);

  // Keep loop-selection inside [start, end]: when the playhead runs past the
  // trim end while loop mode is on, jump back to the trim start.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onTime = () => {
      setPlayhead(v.currentTime);
      setPlaying(!v.paused);
      if (loopSelRef.current && effEnd > 0 && v.currentTime >= effEnd) {
        if (effEnd - startSec < 0.3) {
          setLoopSel(false);
          v.pause();
        } else {
          v.currentTime = startSec;
        }
      }
    };
    const onPlay = () => setPlaying(true);
    const onPause = () => {
      setPlaying(false);
      if (loopSelRef.current) setLoopSel(false);
    };
    v.addEventListener("timeupdate", onTime);
    v.addEventListener("play", onPlay);
    v.addEventListener("pause", onPause);
    return () => {
      v.removeEventListener("timeupdate", onTime);
      v.removeEventListener("play", onPlay);
      v.removeEventListener("pause", onPause);
    };
  }, [effEnd, startSec]);

  // Clamp playhead display when the video metadata first loads.
  useEffect(() => {
    setPlayhead((p) => Math.min(p, duration || p));
  }, [duration]);

  const trackSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    seek(ratio * duration);
  };

  const leftPct = duration ? (startSec / duration) * 100 : 0;
  const widthPct = duration ? (selLen / duration) * 100 : 0;
  const headPct = duration ? (Math.min(playhead, duration) / duration) * 100 : 0;
  const captionPreview = editCaption.trim().slice(0, 140);

  return (
    <Card className="border-primary/30">
      <CardContent className="flex flex-col gap-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Scissors className="h-4 w-4 text-primary" /> Reel engine — watch while you edit
          </p>
          <span className="text-[11px] text-muted-foreground">
            {fmt(startSec)} → {trimEnd.trim() === "" ? "end" : fmt(effEnd)} · {selLen.toFixed(1)}s selected
            {duration ? ` · ${duration.toFixed(1)}s total` : ""}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* LEFT: live 9:16 preview with TikTok-style caption overlay */}
          <div className="flex flex-col items-center gap-2">
            <div className="relative w-full max-w-[240px] overflow-hidden rounded-[28px] border border-neutral-700 bg-black">
              <div className="relative aspect-[9/16] w-full">
                <video
                  ref={videoRef}
                  key={src}
                  src={src}
                  playsInline
                  preload="auto"
                  onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
                  onPlay={silenceOthers}
                  className="absolute inset-0 h-full w-full object-cover"
                />
                {/* live caption overlay — upper third, safe from HUD */}
                {captionPreview && (
                  <div className="pointer-events-none absolute inset-x-3 top-[18%] z-10 flex justify-center">
                    <p
                      className="text-center text-[15px] font-extrabold leading-snug text-white"
                      style={{ textShadow: "-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000, 0 2px 8px rgba(0,0,0,.8)" }}
                    >
                      {captionPreview}
                    </p>
                  </div>
                )}
                {/* safe-zone guides */}
                <div aria-hidden="true" className="pointer-events-none absolute inset-x-2 bottom-24 top-16 rounded-lg border border-dashed border-emerald-400/50" />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button variant="outline" size="sm" onClick={togglePlay} aria-label={playing ? "Pause" : "Play"}>
                {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                {playing ? "Pause" : "Play"}
              </Button>
              <Button variant="outline" size="sm" onClick={playSelection} disabled={!duration}>
                <Play className="h-4 w-4" /> Play selection
              </Button>
              {loopSel && (
                <span className="rounded-full bg-primary/15 px-2.5 py-1 font-mono text-[10px] font-bold text-primary">
                  Looping {fmt(startSec)}→{trimEnd.trim() === "" ? "end" : fmt(effEnd)}
                </span>
              )}
              <span className="font-mono text-[11px] text-muted-foreground">
                {fmt(playhead)} / {fmt(duration)}
              </span>
            </div>
          </div>

          {/* RIGHT: timeline + trim + caption */}
          <div className="flex flex-col gap-3">
            {/* clickable timeline */}
            <div className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">Timeline — click to seek, drag the sliders to trim</span>
              <div
                role="slider"
                aria-label="Seek"
                aria-valuemin={0}
                aria-valuemax={Math.round(duration || 0)}
                aria-valuenow={Math.round(playhead)}
                tabIndex={0}
                onClick={trackSeek}
                onKeyDown={(e) => {
                  if (e.key === "ArrowLeft") seek(playhead - 1);
                  if (e.key === "ArrowRight") seek(playhead + 1);
                }}
                className="relative h-10 cursor-pointer overflow-hidden rounded-lg border border-border bg-white/[0.04]"
              >
                <div className="absolute inset-y-0 rounded bg-primary/25" style={{ left: `${leftPct}%`, width: `${widthPct}%` }} />
                <div className="absolute inset-y-0 w-0.5 bg-white shadow" style={{ left: `${headPct}%` }} />
                <div className="absolute inset-y-0 w-1 bg-primary" style={{ left: `${leftPct}%` }} title="Trim start" />
                <div className="absolute inset-y-0 w-1 bg-primary" style={{ left: `${Math.min(100, leftPct + widthPct)}%` }} title="Trim end" />
              </div>
            </div>

            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Playhead (seconds) — scrub the video
              <input
                type="range" min={0} max={Math.max(duration, 0.1)} step={0.1} value={Math.min(playhead, duration || playhead)}
                onChange={(e) => seek(Number(e.target.value))}
                aria-label="Playhead scrub"
                className="w-full accent-primary"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                Trim start (seconds)
                <input
                  type="number" min={0} step={0.5} value={trimStart}
                  onChange={(e) => onTrimStartChange(e.target.value)}
                  aria-label="Trim start in seconds"
                  className="h-10 rounded-lg border border-border bg-white/[0.03] px-3 text-sm text-foreground"
                />
                <input
                  type="range" min={0} max={Math.max(duration, 0.1)} step={0.1} value={Math.min(startSec, duration || 0)}
                  onChange={(e) => onTrimStartChange(Number(e.target.value).toFixed(1))}
                  aria-label="Trim start handle"
                  className="w-full accent-primary"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                Trim end (seconds, empty = keep to end)
                <input
                  type="number" min={0} step={0.5} value={trimEnd} placeholder="e.g. 12.5"
                  onChange={(e) => onTrimEndChange(e.target.value)}
                  aria-label="Trim end in seconds"
                  className="h-10 rounded-lg border border-border bg-white/[0.03] px-3 text-sm text-foreground"
                />
                <input
                  type="range" min={0} max={Math.max(duration, 0.1)} step={0.1} value={Math.min(effEnd, duration || 0)}
                  onChange={(e) => onTrimEndChange(Number(e.target.value).toFixed(1))}
                  aria-label="Trim end handle"
                  className="w-full accent-primary"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={setStartToPlayhead}>Set start to playhead ({fmt(playhead)})</Button>
              <Button variant="outline" size="sm" onClick={setEndToPlayhead} disabled={playhead <= startSec}>Set end to playhead</Button>
              <Button variant="outline" size="sm" onClick={() => { onTrimStartChange("0"); onTrimEndChange(""); }}>Full clip</Button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <label htmlFor="reel-engine-caption" className="text-xs text-muted-foreground">
                Post caption — live on the preview, saved to the reel, travels on dispatch
              </label>
              {editCaption !== generatedCaption && (
                <button
                  type="button"
                  onClick={() => onCaptionChange(generatedCaption)}
                  className="shrink-0 text-[11px] font-semibold text-primary hover:underline"
                >
                  Use generated caption
                </button>
              )}
            </div>
            <Textarea
              id="reel-engine-caption"
              value={editCaption}
              onChange={(e) => onCaptionChange(e.target.value)}
              rows={3}
              aria-label="Edited post caption"
            />
            <p className="text-[11px] text-muted-foreground">
              Burned word-captions are pixels — they move with the trim untouched. The overlay above is your post
              caption preview, framed inside the safe zone.
            </p>

            {/* ── Insert a picture or video part between two cuts ── */}
            <div className="flex flex-col gap-2 rounded-xl border border-dashed border-border p-3">
              <p className="flex items-center gap-1.5 text-xs font-semibold">
                <Film className="h-3.5 w-3.5 text-primary" /> Insert clip — cut here, drop something in between
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept="video/mp4,image/jpeg,image/png,image/webp"
                onChange={(e) => onPickFile(e.target.files?.[0] ?? null)}
                aria-label="Upload a picture or video part to insert"
                className="text-xs text-muted-foreground file:mr-2 file:rounded-lg file:border-0 file:bg-primary/10 file:px-3 file:py-1.5 file:text-[11px] file:font-semibold file:text-primary hover:file:bg-primary/20"
              />
              {insertFile && (
                <div className="flex flex-col gap-2 rounded-lg bg-white/[0.03] p-2">
                  <p className="flex items-center gap-1.5 text-[11px]">
                    {insertFile.type.startsWith("image/") ? <ImagePlus className="h-3.5 w-3.5" /> : <Film className="h-3.5 w-3.5" />}
                    <span className="truncate font-semibold">{insertFile.name}</span>
                    <span className="shrink-0 text-muted-foreground">{(insertFile.size / 1024 / 1024).toFixed(1)} MB</span>
                  </p>
                  {/image\//.test(insertFile.type) || /\.(jpe?g|png|webp)$/i.test(insertFile.name) ? (
                    <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
                      Show picture for (seconds)
                      <input
                        type="number"
                        min={1}
                        max={10}
                        step={0.5}
                        value={insertDuration}
                        onChange={(e) => setInsertDuration(e.target.value)}
                        aria-label="Inserted picture duration in seconds"
                        className="h-8 w-20 rounded-lg border border-border bg-white/[0.03] px-2 text-xs text-foreground"
                      />
                    </label>
                  ) : null}
                  <Button size="sm" onClick={() => void doInsert()} disabled={inserting}>
                    {inserting ? (
                      <><Loader2 className="animate-spin" /> Merging…</>
                    ) : (
                      <>Insert at playhead ({fmt(videoRef.current?.currentTime ?? playhead)})</>
                    )}
                  </Button>
                </div>
              )}
              {insertNote && <p className="text-[11px] text-muted-foreground">{insertNote}</p>}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
          <Button onClick={onApply} disabled={saving}>
            {saving ? <><Loader2 className="animate-spin" /> Saving…</> : <><Check /> Apply edit</>}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
