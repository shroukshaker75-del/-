"use client";


import "react";

import { Facebook, Instagram, Music2, Sparkles, Youtube } from "lucide-react";

import "@/components/PageHeader";

import "@/components/ui/button";

import "@/components/ui/card";

import "@/components/ConfirmDialog";

import "@/components/ui/select";

import "@/components/ui/textarea";

import "@/components/VideoLightbox";

import { getOrgId } from "@/features/workspace/hooks/selection";

import { clearStored, readStoredJSON } from "@/shared/hooks/persistent-state";

import "@/features/short-video/contracts/generation";

import { VIDEO_TYPE_LABELS } from "@ai-marketing-os/domain/client";

import "@/features/short-video/components/CaptionsSettings";

import "@/features/image-generation/components/ReferenceImagePicker";


// ─── Video Studio ────────────────────────────────────────────────────────────
// Minutes-long platform videos from a text prompt. The platform is chosen
// BEFORE creation and drives the shape: YouTube / Facebook render 16:9
// landscape, TikTok / Instagram render 9:16 vertical. Gemini plans chapters,
// Pexels footage + neural voiceover + burned-in captions are rendered per
// chapter with ffmpeg, then concatenated. Rendering takes minutes: POST
// answers 202 with a PENDING row and this page polls every 5s until the
// player is ready. (Shorts live in Reels Studio — this studio is long-form.)

export type Platform = "youtube" | "facebook" | "tiktok" | "instagram";


export const PLATFORMS: { id: Platform; label: string; aspect: string }[] = [
  { id: "youtube", label: "YouTube", aspect: "16:9" },
  { id: "facebook", label: "Facebook", aspect: "16:9" },
  { id: "tiktok", label: "TikTok", aspect: "9:16" },
  { id: "instagram", label: "Instagram", aspect: "9:16" },
];


export function PlatformIcon({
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


export function platformLabel(platform: string): string {
  return PLATFORMS.find((p) => p.id === platform)?.label ?? platform;
}


export function videoTypeLabel(videoType: string): string {
  return VIDEO_TYPE_LABELS[videoType as keyof typeof VIDEO_TYPE_LABELS] ?? videoType;
}


export const VIDEOS_CACHE_PREFIX = "video-studio:videos-cache:v2:";

export const PENDING_INTENT_KEY = "video-studio:pending-intent";


export function videosCacheKey(): string {
  try {
    return `${VIDEOS_CACHE_PREFIX}${getOrgId()}`;
  } catch {
    return `${VIDEOS_CACHE_PREFIX}default`;
  }
}


export interface PendingIntent {
  kind: "youtube" | "agnes";
  startedAt: number;
  payload: Record<string, unknown>;
}


export function readIntent(): PendingIntent | null {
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


export interface VideoChapter {
  title: string;
  startSeconds: number;
  durationSeconds: number;
  pexelsUrl?: string;
  videographer?: string;
}


export interface VideoRow {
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
export const PENDING_TIMEOUT_MS = 55 * 60 * 1000;


export function formatStamp(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
