"use client";

import { useEffect } from "react";
import { Play, X } from "lucide-react";

// ─── VideoLightbox ───────────────────────────────────────────────────────────
// Shared thumbnail + lightbox pair for the video libraries: grids stay compact
// (small muted preview, no controls) and clicking any thumbnail opens the
// full player in a modal with the details slot underneath.

export function VideoThumb({
  url,
  vertical,
  duration,
  badge,
  title,
  onOpen,
}: {
  url: string;
  vertical: boolean;
  duration: string | null;
  badge?: React.ReactNode;
  title: string;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      title={title}
      aria-label={`Play ${title}`}
      className="group relative block w-full overflow-hidden rounded-lg bg-black"
    >
      <video
        muted
        playsInline
        preload="metadata"
        src={url}
        className={
          vertical ? "mx-auto aspect-[9/16] max-h-[220px] w-auto" : "aspect-video w-full"
        }
      />
      <span className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/30">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-black/60 opacity-0 transition-all group-hover:opacity-100">
          <Play className="h-5 w-5 fill-white text-white" />
        </span>
      </span>
      {badge}
      {duration !== null && (
        <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[10px] text-white">
          {duration}
        </span>
      )}
    </button>
  );
}

export function VideoLightbox({
  url,
  title,
  vertical,
  onClose,
  children,
}: {
  url: string;
  title: string;
  vertical: boolean;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={`flex max-h-[90vh] w-full flex-col gap-3 overflow-y-auto rounded-xl border border-border bg-card p-4 ${
          vertical ? "max-w-md" : "max-w-3xl"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{title}</p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close player"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-white/10 hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <video
          controls
          autoPlay
          playsInline
          preload="auto"
          src={url}
          className={`w-full rounded-lg bg-black ${vertical ? "mx-auto aspect-[9/16] max-h-[62vh] w-auto" : "aspect-video"}`}
        />
        {children}
      </div>
    </div>
  );
}
