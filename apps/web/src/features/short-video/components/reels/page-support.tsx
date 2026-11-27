"use client";


import { useMemo } from "react";

import "next/link";

import "next/navigation";

import "lucide-react";

import "@/components/PageHeader";

import "@/components/ErrorNotice";

import "@/components/ui/button";

import { Card, CardContent } from "@/components/ui/card";

import "@/components/ConfirmDialog";

import "@/components/ui/textarea";

import "./ReelEditorEngine";

import { RemotionPreviewLoader } from "@/features/short-video/components/editor/RemotionPreviewLoader";

import "@/components/ui/select";

import "@/shared/errors/guidance";

import "@/features/workspace/hooks/selection";

import { usePersistentState } from "@/shared/hooks/persistent-state";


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

export interface ViralShort {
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


export interface SocialAccount {
  id: string;
  platform: string;
  username: string | null;
}


export const ENGINE_LABEL: Record<string, string> = {
  "short-video-maker": "MCP Studio",
  viral: "Viral Engine",
  pexels: "Pexels + Gemini",
  agnes: "Agnes Diffusion",
};


// ─── Remotion preview (Player) above the trim controls ───────────────────────
// Builds the SAME props object the server renders from the live trim/caption
// state, so the preview is the render. Collapsible; the trim + caption
// controls below keep working with either engine.
export function RemotionPreviewToggle({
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
