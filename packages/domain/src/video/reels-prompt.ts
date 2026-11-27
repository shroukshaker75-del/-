import { capPromptText, sanitizePromptField } from "../prompt-utils";
import type { Transcript } from "./reels-types";

// ─── Feature 17: key-moment picker prompt ────────────────────────────────────
// Pure decision surface: the transcript (already transcribed) is the input,
// and the model answers "which 3-4 slices are worth repurposing as reels?".
// The prompt insists on verbatim source regions — no rewriting the actual
// spoken content into a generic hook.

export const REELS_SYSTEM_PROMPT =
  "You are the repurposing editor for a marketing automation engine. You turn one existing " +
  "video into 3-4 short reels by finding the real best moments in the recorded words — " +
  "never inventing quotes that were not actually spoken.";

export interface KeyMomentsPromptLayers {
  /** Human title of the source video (may be empty). */
  videoTitle?: string;
  /** Whisper transcript segments (with startMs/endMs). */
  transcript: Transcript;
  /** Total source duration in ms. */
  durationMs: number;
}

/** Builds the key-moments decision prompt from the transcript. */
export function buildKeyMomentsPrompt(layers: KeyMomentsPromptLayers): string {
  const title = capPromptText(sanitizePromptField(layers.videoTitle) ?? "", 120);
  const durationSec = Math.round(layers.durationMs / 1000);

  const segmentLines = layers.transcript.slice(0, 4000).map(
    (segment) =>
      `- [${toClock(segment.startMs)} - ${toClock(segment.endMs)}] ${truncateForPrompt(segment.text, 300)}`,
  );

  const sections: string[] = [
    `The source video is ${durationSec}s long${title ? `, titled "${title}"` : ""}.`,
    "",
    "=== TRANSCRIPT (verbatim, with timestamps) ===",
    segmentLines.join("\n"),
    "",
    "=== YOUR TASK ===",
    "Pick EXACTLY 3-4 distinct moments worth repurposing as vertical reels. Prefer:",
    "- the sharpest standalone statement or insight (a quote that works out of context),",
    "- a clear pain/promise turnaround (before-embarrassing → after-success),",
    "- a how-to step or data point that stands alone, and",
    "- a memorable story beat with an emotional payoff.",
    "Avoid intros, thanks, rambling and mid-sentence cuts — reels must feel self-contained.",
    "",
    "For each picked moment return:",
    "- index (0-based clip order), startMs/endMs (within the video, ≥1 second each),",
    "- title (≤60 chars — the human file name),",
    "- hook (≤120 chars — the reel's first-line caption, punchy for social feeds),",
    "- caption (≤200 chars — the full on-screen caption for this reel).",
    "Align startMs/endMs exactly with real transcript timestamps — never before the first word of a picked segment.",
    "",
    "STRICT JSON shape:",
    '{ "segments": [ { "index": 0, "startMs": 12345, "endMs": 28000, "title": "…", "hook": "…", "caption": "…" } ] }',
  ];

  return sections.join("\n");
}

function toClock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

function truncateForPrompt(text: string, max: number): string {
  const clean = sanitizePromptField(text) ?? "";
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}