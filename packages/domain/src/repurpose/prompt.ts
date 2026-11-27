import { capPromptText, sanitizePromptField } from "../prompt-utils";
import type { RepurposeSummary } from "./types";
import type { ClipPackItem } from "./types";
import type { Transcript } from "../video/reels-types";

// ─── Feature 18: repurpose prompts (summary + clip pack + channel pack) ──────
// Pure promptware: the transcript/summary is the input, the model answers with
// summary / clip choices / channel-pack brief. Validation lives in engine.ts —
// the prompt only shapes the answer.

export const REPURPOSE_SYSTEM_PROMPT =
  "You are the repurposing strategist for a marketing automation engine. You take ONE finished " +
  "video and turn it into the business's full content system: a summary, up to 10 standalone " +
  "clips each ready to publish, and the copy assets the channel pack needs — ALL derived strictly " +
  "from the actual spoken content. You never invent facts the video did not say.";

// ─── Summary ─────────────────────────────────────────────────────────────────

export interface SummaryPromptLayers {
  /** Human title of the source video (may be empty). */
  videoTitle?: string;
  /** Whisper transcript segments (with startMs/endMs). */
  transcript: Transcript;
}

/** Builds the video-summary prompt from the transcript. */
export function buildSummaryPrompt(layers: SummaryPromptLayers): string {
  const title = capPromptText(sanitizePromptField(layers.videoTitle) ?? "", 120);
  const segmentLines = layers.transcript.slice(0, 4000).map(
    (segment) =>
      `- [${toClock(segment.startMs)} - ${toClock(segment.endMs)}] ${truncateForPrompt(segment.text, 300)}`,
  );

  return [
    `The source video${title ? ` is titled "${title}" and` : ""} covers the following transcript:`,
    "",
    "=== TRANSCRIPT (verbatim, with timestamps) ===",
    segmentLines.join("\n"),
    "",
    "=== YOUR TASK ===",
    "Summarize what this video actually teaches or sells. Return:",
    "- oneLiner (10-300 chars — the video's essence in one sentence),",
    "- highlights (3-8 standalone value points, each 10-180 chars),",
    "- topic (2-80 chars — a clean topic label that later assets will cite as their pillar),",
    "- keywords (up to 10 short searchable terms).",
    "Stay strictly inside what the transcript says. Do not add facts from outside the video.",
    "",
    "STRICT JSON shape:",
    '{ "oneLiner": "…", "highlights": ["…"], "topic": "…", "keywords": ["…"] }',
  ].join("\n");
}

// ─── Clip pack ───────────────────────────────────────────────────────────────

export interface ClipPackPromptLayers {
  /** Human title of the source video (may be empty). */
  videoTitle?: string;
  /** Whisper transcript segments (with startMs/endMs). */
  transcript: Transcript;
  /** Total source duration in ms. */
  durationMs: number;
  /** How many clips to pick (1-10, default 4). */
  clipCount?: number;
}

/**
 * Builds the clip-pack prompt: pick N moments worth repurposing, each with
 * full publish metadata (title/hook/caption/description/hashtags). Bigger than
 * Feature 17's 3-4 so repurposing covers the whole video, not just the peaks.
 */
export function buildClipPackPrompt(layers: ClipPackPromptLayers): string {
  const title = capPromptText(sanitizePromptField(layers.videoTitle) ?? "", 120);
  const durationSec = Math.round(layers.durationMs / 1000);
  const clipCount = Math.min(10, Math.max(1, layers.clipCount ?? 4));

  const segmentLines = layers.transcript.slice(0, 4000).map(
    (segment) =>
      `- [${toClock(segment.startMs)} - ${toClock(segment.endMs)}] ${truncateForPrompt(segment.text, 300)}`,
  );

  return [
    `The source video is ${durationSec}s long${title ? `, titled "${title}"` : ""}.`,
    "",
    "=== TRANSCRIPT (verbatim, with timestamps) ===",
    segmentLines.join("\n"),
    "",
    "=== YOUR TASK ===",
    `Pick EXACTLY ${clipCount} DISTINCT moment${clipCount === 1 ? "" : "s"} worth repurposing as standalone vertical clips. Prefer:`,
    "- the sharpest standalone statements and insights (quotes that work out of context),",
    "- clear pain/promise turnarounds (before-embarrassing → after-success),",
    "- how-to steps and data points that stand alone, and",
    "- memorable story beats with emotional payoff.",
    "Cover the full arc of the video — intro, body beats, and a strong closer — so the pack",
    "is reusable across a week of posting, not just the single best minute.",
    "Avoid mid-sentence cuts; clips must feel self-contained.",
    "",
    "For each picked moment return:",
    "- index (0-based clip order),",
    "- startMs/endMs (inside the video, ≥1 second each, aligned to real transcript timestamps),",
    "- title (≤60 chars — human file name),",
    "- hook (≤120 chars — scroll-stopping first line for the feed),",
    "- caption (10-500 chars — full caption with a light CTA; hashtags as words here too),",
    "- description (10-300 chars — platform-native publish description),",
    "- hashtags (up to 8 short tags, no leading #).",
    "",
    "STRICT JSON shape:",
    '{ "clips": [ { "index": 0, "startMs": 12345, "endMs": 28000, "title": "…", "hook": "…", "caption": "…", "description": "…", "hashtags": ["…"] } ] }',
  ].join("\n");
}

// ─── Channel pack (feeds the existing content factory engine) ────────────────

export interface ChannelPackBriefLayers {
  /** The derived source summary. */
  summary: RepurposeSummary;
  /** The selected clips (their hooks/captions ground the copy). */
  clips: ClipPackItem[];
}

/** Builds the campaign brief the channel pack factory is grounded on. */
export function buildChannelPackBrief(layers: ChannelPackBriefLayers): string {
  const clipLines = layers.clips.slice(0, 10).map(
    (clip) => `- Clip ${clip.index + 1} "${clip.title}": ${truncateForPrompt(clip.hook, 120)}`,
  );

  return [
    `Repurpose the finished source video titled ${truncateForPrompt(layers.summary.topic, 80)} into the channel pack.`,
    "",
    "=== SOURCE SUMMARY ===",
    layers.summary.oneLiner,
    "",
    `HIGHLIGHTS:${layers.summary.highlights.map((h) => `\n- ${h}`).join("")}`,
    "",
    `KEYWORDS: ${layers.summary.keywords.join(", ")}`,
    "",
    "=== THE CLIPS (already cut — their hooks are real, reusable) ===",
    clipLines.join("\n"),
    "",
    "=== YOUR TASK ===",
    "Write each requested channel asset FROM THIS EVIDENCE ONLY — the summary, highlights and clip hooks above.",
    "Every asset's pillar must be the exact source topic. Keep the language tight and platform-appropriate.",
  ].join("\n");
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