"use client";


import "react";

import "lucide-react";

import "@/components/PageHeader";

import "@/components/ErrorNotice";

import "@/components/ui/button";

import { Card, CardContent } from "@/components/ui/card";

import "@/components/ui/input";

import "@/components/ui/select";

import "@/components/ui/textarea";

import "@/shared/errors/guidance";

import "@/features/workspace/hooks/selection";

import "@/features/short-video/contracts/music";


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

export interface SourceRow {
  id: string;
  kind: "UPLOAD" | "YOUTUBE";
  filename: string | null;
  sourceUrl: string | null;
  durationMs: number | null;
  status: string;
  error: string | null;
  createdAt: string;
}


export interface Analysis {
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


export interface SubtitleStyleValue {
  font: string;
  fill: string;
  highlight: string;
  stroke: number;
  animation: "karaoke" | "word-pop" | "fade";
  position: "lower-third" | "center" | "top";
}


export const STYLE_PRESETS: Record<string, { label: string; hint: string; style: SubtitleStyleValue }> = {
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


export const SILENCE_PRESET_LABELS: Record<string, string> = {
  aggressive: "Aggressive · gaps ≥ 0.5s",
  balanced: "Balanced · gaps ≥ 0.8s",
  gentle: "Gentle · gaps ≥ 1.2s",
};


export interface BrollCandidate {
  pexelsId: number;
  previewImage: string | null;
  pageUrl: string;
  videographer: string | null;
  downloadUrl: string;
  width: number;
  height: number;
}


export interface AddedBroll {
  key: string;
  query: string;
  downloadUrl: string;
  videographer: string | null;
  atSeconds: number;
  durationSeconds: number;
  mode: "insert" | "overlay";
}


export interface VersionRow {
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
export const SOURCE_STAGE_LABEL: Record<string, string> = {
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
export function Timeline(props: {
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


export function formatClock(totalSeconds: number | null): string {
  if (totalSeconds === null || !Number.isFinite(totalSeconds)) return "—";
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}


export function QuestionShell(props: {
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
