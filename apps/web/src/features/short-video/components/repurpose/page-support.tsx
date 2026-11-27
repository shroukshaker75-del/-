"use client";


import "react";

import "lucide-react";

import "@ai-marketing-os/domain/client";

import "@/components/PageHeader";

import "@/components/ErrorNotice";

import "@/components/ui/button";

import "@/components/ui/card";

import "@/components/ui/input";

import "@/components/ui/select";

import "@/components/ui/textarea";

import "@/shared/errors/guidance";

import "@/features/workspace/hooks/selection";


// ─── Repurpose ─────────────────────────────────────────────────────────────────
// Two sections, one footage pipeline:
//   1. VIDEO TO REELS — YouTube link or upload → worker (Whisper + LLM hooks +
//      ffmpeg) cuts MULTIPLE ranked 9:16 clips; styled kinetic subtitles burned
//      per clip (captions on/off + auto/custom text); editable smart caption.
//   2. CONTENT FACTORY (Feature 18) — COMPLETED source → summary + up to 10
//      clips + channel pack. AI-generated reels (MCP / Pexels + Gemini, no
//      footage) live on the Reels / Shorts page.

export interface SourceRow {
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


export interface CutClipRow {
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


export interface CutSourceDetail {
  id: string;
  kind: string;
  filename: string | null;
  sourceUrl: string | null;
  durationMs: number | null;
  status: string;
  error: string | null;
  clips: CutClipRow[];
}


export interface ProjectRow {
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


export interface ClipRow {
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


export interface BatchDetail {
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


export const CUT_OPEN_STATUSES = ["PENDING", "DOWNLOADING", "INGESTING", "TRANSCRIBING", "PLANNING"];


export function formatClock(ms: number): string {
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}


export function formatRange(startMs: number, endMs: number): string {
  return `${formatClock(startMs)} - ${formatClock(endMs)} (${Math.round((endMs - startMs) / 1000)}s)`;
}


/** Deterministic heuristic rank shown as "Est." — never a fake viral guarantee. */
export function estimateScore(clip: CutClipRow, index: number): number {
  let score = 90 - index * 4;
  if (/\?/.test(clip.hook)) score += 3;
  if (/you|your|stop|secret|truth|why|how/i.test(clip.hook)) score += 2;
  const secs = (clip.endMs - clip.startMs) / 1000;
  if (secs >= 25 && secs <= 50) score += 2;
  if (clip.title.length <= 60) score += 1;
  if (clip.status === "FAILED") score -= 15;
  return Math.max(68, Math.min(97, score));
}


export function scoreLabel(score: number): string {
  if (score >= 93) return "Viral Hook";
  if (score >= 88) return "Strong Hook";
  if (score >= 80) return "Good";
  return "Fast Paced";
}


export function statusBadge(status: string): string {
  switch (status) {
    case "COMPLETED":
      return "text-emerald-400";
    case "FAILED":
      return "text-rose-400";
    default:
      return "text-amber-400";
  }
}
