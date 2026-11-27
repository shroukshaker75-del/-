// ─── CaptionLine — TikTok-style burned captions as React ────────────────────
// Replaces ASS karaoke (\k) timing with frame-quantized word highlighting
// (≤33ms error at 30fps — visually identical). Resolution-independent: all
// placement uses percentages so the same component serves 9:16 and 16:9.

import React, { useMemo } from "react";
import { interpolate, useCurrentFrame } from "remotion";
import type { CaptionAnimation, CaptionCue, CaptionPosition, CaptionStyle } from "./caption-layout";

const POSITION_STYLE: Record<CaptionPosition, React.CSSProperties> = {
  "lower-third": { top: "auto", bottom: "17%", justifyContent: "center" },
  center: { top: "38%", bottom: "auto", justifyContent: "center" },
  top: { top: "18%", bottom: "auto", justifyContent: "center" },
};

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(0,0,0,${alpha})`;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

export interface CaptionLineProps {
  cue: CaptionCue;
  style: CaptionStyle;
  /** 0-100: max share of the line width (mirrors ASS wrap behavior). */
  maxWidthPct?: number;
  /** Base font size in px — 76 matches the ASS TikTok style at 1080x1920. */
  baseFontPx?: number;
}

export const CaptionLine: React.FC<CaptionLineProps> = ({ cue, style, maxWidthPct = 86, baseFontPx = 72 }) => {
  const frame = useCurrentFrame();
  const local = frame - cue.startFrame;
  const total = Math.max(1, cue.endFrame - cue.startFrame);

  const words = useMemo(() => {
    const parts = cue.text.split(/\s+/).filter(Boolean);
    return parts.map((word, i) => {
      const start = Math.floor((i / parts.length) * total);
      const end = Math.floor(((i + 1) / parts.length) * total);
      return { word, start, end: Math.max(end, start + 1) };
    });
  }, [cue.text, total]);

  const opacity =
    style.animation === "fade"
      ? interpolate(local, [0, 4, total - 4, total], [0, 1, 1, 0], { extrapolateRight: "clamp" })
      : 1;

  const pos = POSITION_STYLE[style.position] ?? POSITION_STYLE["lower-third"];

  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        display: "flex",
        pointerEvents: "none",
        opacity,
        ...pos,
      }}
    >
      <p
        style={{
          margin: "0 auto",
          maxWidth: `${maxWidthPct}%`,
          textAlign: "center",
          fontFamily: `${style.fontFamily}, Arial, sans-serif`,
          fontWeight: 800,
          fontSize: baseFontPx,
          lineHeight: 1.25,
          color: style.fill,
          textShadow: [
            `-${style.stroke}px -${style.stroke}px 0 rgba(0,0,0,0.85)`,
            `${style.stroke}px -${style.stroke}px 0 rgba(0,0,0,0.85)`,
            `-${style.stroke}px ${style.stroke}px 0 rgba(0,0,0,0.85)`,
            `${style.stroke}px ${style.stroke}px 0 rgba(0,0,0,0.85)`,
            "0 6px 24px rgba(0,0,0,0.8)",
          ].join(","),
          backgroundColor: hexToRgba("#000000", 0.28),
          borderRadius: Math.round(baseFontPx * 0.24),
          padding: `${Math.round(baseFontPx * 0.16)}px ${Math.round(baseFontPx * 0.32)}px`,
        }}
      >
        {words.map((w, i) => {
          const active = local >= w.start && local < w.end;
          const spoken = local >= w.end;
          const scale =
            style.animation === "word-pop" && active
              ? interpolate(local - w.start, [0, 2], [1.35, 1], { extrapolateRight: "clamp" })
              : 1;
          const color =
            style.animation === "karaoke"
              ? spoken || active
                ? style.highlight
                : style.fill
              : active
                ? style.highlight
                : style.fill;
          return (
            <span key={`${w.word}-${i}`} style={{ color, display: "inline-block", transform: `scale(${scale})` }}>
              {w.word}
              {i < words.length - 1 ? " " : ""}
            </span>
          );
        })}
      </p>
    </div>
  );
};

export type { CaptionAnimation, CaptionCue, CaptionPosition, CaptionStyle };
