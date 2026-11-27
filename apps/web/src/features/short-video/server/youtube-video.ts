import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import {
  VIDEO_TYPES,
  VIDEO_TYPE_GUIDANCE,
  VIDEO_TYPE_LABELS,
  type VideoType,
} from "@ai-marketing-os/domain";
import { hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import { getMeteredGateway } from "@/server/ai/ai-gateway";
import { downloadPexelsFile, pickFile, searchPexels } from "@/features/short-video/server/pexels-shorts";
import {
  ffmpegExe,
  ffprobeExe,
  probeSubtitleFilter,
  probeVideoEncoder,
  videoEncoderArgs,
} from "@/features/short-video/server/ffmpeg-encoder";
import { estimateWordTimings, pickGeminiVoice, synthesizeGeminiSpeech } from "@/features/short-video/server/gemini-tts";

// ─── Long-form YouTube engine (no MCP server needed) ─────────────────────────
// Renders a minutes-long platform video from a text prompt:
//   1. Gemini (the business brain LLM) plans CHAPTERS — each with a title,
//      speakable narration in the user's language, and Pexels search queries —
//      plus a platform title, description, and hashtags.
//   2. Pexels footage supplies the visuals, one clip per chapter (landscape
//      for 16:9, portrait for 9:16).
//   3. Gemini native TTS voices every chapter (the narration's own
//      language); word timings are estimated evenly (see gemini-tts.ts).
//   4. ffmpeg renders each chapter in HD with burned-in captions + a chapter
//      title card, then concatenates everything into one file.
//
// Minutes, not seconds: chapter count scales with the requested length and
// the whole render runs as a background job (the API answers 202 first).

export type VideoAspect = "16:9" | "9:16";

/** Posting platform — drives aspect ratio and title/description styling. */
export const VIDEO_PLATFORMS = ["youtube", "facebook", "tiktok", "instagram"] as const;
export type VideoPlatform = (typeof VIDEO_PLATFORMS)[number];

/** Video style — the 11 Video Studio types. Drives chapter planning + footage queries. */
export function normalizeVideoType(raw: unknown): VideoType {
  return typeof raw === "string" &&
    (VIDEO_TYPES as readonly string[]).includes(raw)
    ? (raw as VideoType)
    : "FACELESS";
}

export function videoTypeDirective(videoType: VideoType): string {
  const label = VIDEO_TYPE_LABELS[videoType] ?? videoType;
  const guidance = VIDEO_TYPE_GUIDANCE[videoType] ?? "";
  return guidance ? `${label}: ${guidance}` : label;
}

// ─── Style presets — the render LAYER, not just the script ──────────────────
// Each Video Studio style used to change only the Gemini script wording, so
// every render looked identical. These presets key the actual ffmpeg
// treatment (color grade, music, cut pace, transition, caption look) off the
// picked style so two different styles visibly differ.
export interface VideoRenderPreset {
  /** ffmpeg grade chain after scale/crop; "" = raw, unpolished footage. */
  grade: string;
  /** Music-bed gain under the voice; 0 = no music at all. */
  musicVolume: number;
  /** Whether chapters get a second clip cut in mid-way. */
  cuts: boolean;
  /** Min chapter seconds before a mid-cut is worth it. */
  minCutSeconds: number;
  /** xfade transition name + length between the two clips. */
  transition: string;
  transitionSeconds: number;
  captions: {
    /** ASS BGR primary colour for the karaoke line. */
    primaryColour: string;
    italic?: boolean;
    /** Show the "Part N" title card (off for raw/authentic styles). */
    showTitle?: boolean;
  };
}

export const VIDEO_RENDER_PRESETS: Record<VideoType, VideoRenderPreset> = {
  PRODUCT_DEMO: {
    grade: "eq=contrast=1.07:saturation=1.12:brightness=0.03,unsharp=5:5:0.5:3:3:0.2",
    musicVolume: 0.12, cuts: true, minCutSeconds: 9, transition: "fade", transitionSeconds: 0.5,
    captions: { primaryColour: "&H00FFFFFF" },
  },
  UGC: {
    // Authentic = deliberately raw: no grade, no music, snappy hard cuts.
    grade: "", musicVolume: 0, cuts: true, minCutSeconds: 7,
    transition: "fade", transitionSeconds: 0.25,
    captions: { primaryColour: "&H00FFFFFF", showTitle: false },
  },
  TALKING_HEAD: {
    grade: "eq=contrast=1.04:saturation=1.05:brightness=0.02",
    musicVolume: 0.08, cuts: false, minCutSeconds: 9, transition: "fade", transitionSeconds: 0.5,
    captions: { primaryColour: "&H00FFFFFF", showTitle: false },
  },
  FACELESS: {
    grade: "eq=contrast=1.06:saturation=1.15:brightness=0.015,unsharp=5:5:0.5:3:3:0.2",
    musicVolume: 0.14, cuts: true, minCutSeconds: 9, transition: "fade", transitionSeconds: 0.6,
    captions: { primaryColour: "&H0000FFFF" },
  },
  ADVERTISEMENT: {
    grade: "eq=contrast=1.06:saturation=1.15:brightness=0.015,unsharp=5:5:0.5:3:3:0.2",
    musicVolume: 0.14, cuts: true, minCutSeconds: 9, transition: "fade", transitionSeconds: 0.6,
    captions: { primaryColour: "&H0000FFFF" },
  },
  TESTIMONIAL: {
    grade: "eq=contrast=1.03:saturation=1.02:brightness=0.01",
    musicVolume: 0.07, cuts: false, minCutSeconds: 9, transition: "fade", transitionSeconds: 0.7,
    captions: { primaryColour: "&H00FFFFFF", showTitle: false },
  },
  EDUCATIONAL: {
    grade: "eq=contrast=1.05:saturation=1.08:brightness=0.03,unsharp=5:5:0.4:3:3:0.2",
    musicVolume: 0.08, cuts: true, minCutSeconds: 9, transition: "fade", transitionSeconds: 0.4,
    captions: { primaryColour: "&H00FFFFFF" },
  },
  STORYTELLING: {
    // Cinematic: crushed-contrast warm grade, long dissolves, fewer cuts.
    grade: "eq=contrast=1.12:saturation=0.90:brightness=-0.01,curves=r='0/0.03 0.5/0.52 1/0.98':b='0/0.04 0.5/0.48 1/0.96'",
    musicVolume: 0.10, cuts: false, minCutSeconds: 9, transition: "fade", transitionSeconds: 1.2,
    captions: { primaryColour: "&H00FFFFFF", italic: true },
  },
  BEFORE_AFTER: {
    grade: "eq=contrast=1.08:saturation=1.14:brightness=0.02,unsharp=5:5:0.5:3:3:0.2",
    musicVolume: 0.12, cuts: true, minCutSeconds: 9, transition: "slideleft", transitionSeconds: 0.5,
    captions: { primaryColour: "&H0000FFFF" },
  },
  LISTICLE: {
    // Counted lists = fast, snappy: quick wipe cuts, punchy captions.
    grade: "eq=contrast=1.07:saturation=1.18:brightness=0.03,unsharp=5:5:0.6:3:3:0.2",
    musicVolume: 0.14, cuts: true, minCutSeconds: 7, transition: "wipeleft", transitionSeconds: 0.3,
    captions: { primaryColour: "&H0000FFFF" },
  },
  TUTORIAL: {
    grade: "eq=contrast=1.04:saturation=1.06:brightness=0.03",
    musicVolume: 0.08, cuts: true, minCutSeconds: 9, transition: "fade", transitionSeconds: 0.4,
    captions: { primaryColour: "&H00FFFFFF" },
  },
};

export const PLATFORM_LABELS: Record<VideoPlatform, string> = {
  youtube: "YouTube",
  facebook: "Facebook",
  tiktok: "TikTok",
  instagram: "Instagram",
};

/** Platform → aspect: widescreen feeds stay 16:9, short feeds go 9:16. */
export function aspectForPlatform(platform: VideoPlatform): VideoAspect {
  return platform === "tiktok" || platform === "instagram" ? "9:16" : "16:9";
}

export interface YoutubeChapter {
  title: string;
  narration: string;
  queries: string[];
}

export interface YoutubePlan {
  lang: string;
  title: string;
  description: string | null;
  chapters: YoutubeChapter[];
  hashtags: string[];
}

export interface YoutubeRenderChapter {
  title: string;
  startSeconds: number;
  durationSeconds: number;
  pexelsUrl?: string;
  videographer?: string;
}

export interface YoutubeVideoResult {
  ok: boolean;
  videoBytes?: Buffer;
  title?: string;
  description?: string | null;
  hashtags?: string[];
  chapters?: YoutubeRenderChapter[];
  durationSeconds?: number;
  platform?: VideoPlatform;
  videoType?: VideoType;
  aspectRatio?: VideoAspect;
  voiceLang?: string;
  voice?: string;
  /** Set when narration TTS was unreachable and chapters rendered silent
   *  (footage + title cards, no voiceover). Human-readable reason. */
  voiceFailed?: string | null;
  error?: string;
  message?: string;
}

const LEAD_IN_MS = 400;
/** ~130 spoken words per minute. */
const WORDS_PER_MINUTE = 130;

const YoutubePlanSchema = z.object({
  lang: z.string().min(2).max(12),
  title: z.string().min(4).max(120),
  description: z.string().max(2000).nullable(),
  chapters: z
    .array(
      z.object({
        title: z.string().min(2).max(80),
        narration: z.string().min(20).max(1400),
        queries: z.array(z.string()).min(1).max(3),
      }),
    )
    .min(1)
    .max(8),
  hashtags: z.array(z.string()).max(10),
});

function chapterCountFor(targetMinutes: number): number {
  if (targetMinutes <= 1) return 2;
  if (targetMinutes <= 2) return 3;
  if (targetMinutes <= 3) return 5;
  return 7;
}

function fallbackPlan(prompt: string, targetMinutes: number): YoutubePlan {
  const count = chapterCountFor(targetMinutes);
  const sentences = prompt
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const wordsPerChapter = Math.max(40, Math.round((targetMinutes * WORDS_PER_MINUTE) / count));
  const chapters: YoutubeChapter[] = [];
  for (let i = 0; i < count; i += 1) {
    const slice = sentences.slice(
      Math.floor((i * sentences.length) / count),
      Math.floor(((i + 1) * sentences.length) / count),
    );
    const text = (slice.length > 0 ? slice.join(" ") : prompt).slice(0, 1200);
    const keywords = text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 3)
      .slice(0, 3)
      .join(" ");
    chapters.push({
      title: `Part ${i + 1}`,
      narration: text.split(/\s+/).slice(0, wordsPerChapter).join(" ") || text,
      queries: [keywords || "nature landscape", "city aerial"],
    });
  }
  return {
    lang: "en-US",
    title: prompt.slice(0, 100),
    description: null,
    chapters,
    hashtags: [],
  };
}

async function planYoutube(
  organizationId: string,
  prompt: string,
  targetMinutes: number,
  platform: VideoPlatform,
  videoType: VideoType = "FACELESS",
): Promise<YoutubePlan> {
  const count = chapterCountFor(targetMinutes);
  const totalWords = Math.round(targetMinutes * WORDS_PER_MINUTE);
  const wordsEach = Math.round(totalWords / count);
  const platformLabel = PLATFORM_LABELS[platform];
  const isShortFeed = platform === "tiktok" || platform === "instagram";
  const style = videoTypeDirective(videoType);
  if (!hasLLMProviderConfigured()) return fallbackPlan(prompt, targetMinutes);
  try {
    const gateway = getMeteredGateway({
      organizationId,
      feature: "video/youtube",
      step: "chapter-plan",
      lite: true,
    });
    const raw = (await gateway.generateStructuredOutput(
      [
        `You outline a ${VIDEO_TYPE_LABELS[videoType] ?? videoType} ${platformLabel} video from a user brief.`,
        `Video style (follow this throughout — narration tone, chapter structure, footage): ${style}.`,
        `Detect the brief's language and write EVERYTHING (narrations, title, description) in that same language. Report it as BCP-47 in "lang" (e.g. en-US, ar-EG).`,
        `Split the brief into exactly ${count} chapters. Each chapter narration is spoken at pace and must run ~${Math.round(
          (targetMinutes * 60) / count,
        )}s: about ${wordsEach} words, plain speakable text, no stage directions, no quotes. Open chapter 1 with a bold hook${isShortFeed ? " and keep energy high for a scrolling audience" : ""}.`,
        'Each chapter also gets 2 short Pexels search queries (2-4 concrete visual ENGLISH nouns each, e.g. "ocean waves aerial").',
        isShortFeed
          ? 'Return JSON: { lang, title: punchy short-feed title (<=60 chars, hook-first), description: 1-2 sentence caption for the post (or null), chapters: [{ title, narration, queries }], hashtags: up to 8 lowercase tags without # }'
          : 'Return JSON: { lang, title: punchy YouTube title (<=100 chars), description: 2-4 sentence video description for the YouTube description box (or null), chapters: [{ title, narration, queries }], hashtags: up to 8 lowercase tags without # }',
        "Brief: " + prompt.slice(0, 1500),
      ].join("\n"),
      YoutubePlanSchema,
    )) as z.infer<typeof YoutubePlanSchema>;
    const plan = YoutubePlanSchema.parse(raw);
    return {
      lang: plan.lang.trim() || "en-US",
      title: plan.title.trim(),
      description: plan.description,
      chapters: plan.chapters.map((c) => ({
        title: c.title.trim(),
        narration: c.narration.replace(/\s+/g, " ").trim(),
        queries: c.queries.map((q) => q.trim()).filter(Boolean),
      })),
      hashtags: plan.hashtags.map((h) => h.replace(/^#/, "").toLowerCase()),
    };
  } catch {
    return fallbackPlan(prompt, targetMinutes);
  }
}

interface TtsWord {
  text: string;
  startMs: number;
  endMs: number;
}

async function runChapterTts(
  dir: string,
  index: number,
  voice: string,
  narration: string,
): Promise<{ audioPath: string; words: TtsWord[]; voice: string }> {
  const audioPath = join(dir, `voice-${index}.mp3`);
  // Same backend swap as the shorts engine (see viral-shorts.ts runTts):
  // edge-tts is blocked at Microsoft's side, so chapters voice via Gemini.
  // WAV bytes under an .mp3 name — ffmpeg probes content, not extension.
  const { wav, durationMs, voice: usedVoice } = await synthesizeGeminiSpeech(narration, { voice });
  await writeFile(audioPath, wav);
  const words = estimateWordTimings(narration, durationMs);
  if (words.length === 0) throw new Error("TTS returned no word timings");
  return { audioPath, words, voice: usedVoice };
}

/** True when the TTS error means "service down / not configured" (retryable
 *  and degradable to silent chapters) rather than a bad voice name —
 *  matches the `TTS_UNAVAILABLE:` prefix gemini-tts.ts throws. Exported
 *  for unit tests. */
export function isTtsUnavailable(message: string): boolean {
  return message.includes("TTS_UNAVAILABLE");
}

/** Chapter length when there is no voiceover: spoken words at pace plus the
 *  lead-in and tail padding the voiced path uses. Exported for unit tests. */
export function estimatedChapterSeconds(narration: string): number {
  const words = narration.split(/\s+/).filter(Boolean).length;
  return Math.max(4, (words / WORDS_PER_MINUTE) * 60 + LEAD_IN_MS / 1000 + 0.9);
}

function assTimestamp(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const cs = Math.floor((clamped % 1000) / 10);
  const s = Math.floor(clamped / 1000) % 60;
  const m = Math.floor(clamped / 60_000) % 60;
  const h = Math.floor(clamped / 3_600_000);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function escapeAss(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/{/g, "\\{").replace(/}/g, "\\}");
}

/** Platform captions: bottom-centered karaoke lines + a chapter title card. */
function buildChapterAss(
  words: TtsWord[],
  leadInMs: number,
  chapterTitle: string,
  aspect: VideoAspect,
  captions: VideoRenderPreset["captions"],
): string {
  const vertical = aspect === "9:16";
  const shifted = words.map((w) => ({
    text: w.text,
    start: w.startMs + leadInMs,
    end: w.endMs + leadInMs,
  }));
  const lines: { text: string; start: number; end: number }[][] = [];
  let current: { text: string; start: number; end: number }[] = [];
  const wordsPerLine = vertical ? 3 : 4;
  for (const w of shifted) {
    current.push(w);
    if (current.length >= wordsPerLine) {
      lines.push(current);
      current = [];
    }
  }
  if (current.length > 0) lines.push(current);

  const primary = captions.primaryColour;
  const italicFlag = captions.italic ? 1 : 0;
  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    vertical ? "PlayResX: 1080" : "PlayResX: 1920",
    vertical ? "PlayResY: 1920" : "PlayResY: 1080",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    vertical
      ? `Style: YT,Arial,76,${primary},&H00FFFFFF,&H80000000,&H80000000,-1,${italicFlag},0,0,100,100,0,0,1,3,1,5,40,40,160,1`
      : `Style: YT,Arial,64,${primary},&H00FFFFFF,&H80000000,&H80000000,-1,${italicFlag},0,0,100,100,0,0,1,3,1,2,60,60,90,1`,
    vertical
      ? "Style: Chapter,Arial,88,&H00FFFFFF,&H00FFFFFF,&H80000000,&HA0000000,-1,0,0,0,100,100,0,0,3,4,2,5,40,40,120,1"
      : "Style: Chapter,Arial,96,&H00FFFFFF,&H00FFFFFF,&H80000000,&HA0000000,-1,0,0,0,100,100,0,0,3,4,2,5,60,60,60,1",
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  const toCs = (ms: number): number => Math.max(0, Math.round(ms / 10));
  const events: string[] = [];
  if (captions.showTitle !== false) {
    events.push(`Dialogue: 0,${assTimestamp(0)},${assTimestamp(3200)},Chapter,,0,0,0,,${escapeAss(chapterTitle)}`);
  }
  for (const line of lines) {
    const first = line[0];
    const last = line[line.length - 1];
    if (!first || !last) continue;
    const start = Math.max(0, first.start - 60);
    const end = last.end + 180;
    let cursor = start;
    const parts: string[] = [];
    for (const w of line) {
      const gap = toCs(w.start - cursor);
      const dur = Math.max(1, toCs(w.end - Math.max(cursor, w.start)));
      if (gap > 0) parts.push(`{\\k${gap}}`);
      parts.push(`{\\k${dur}}${escapeAss(w.text)}`);
      cursor = Math.max(cursor, w.start) + dur * 10;
    }
    events.push(`Dialogue: 0,${assTimestamp(start)},${assTimestamp(end)},YT,,0,0,0,,${parts.join(" ")}`);
  }
  return [...header, ...events].join("\n");
}

async function probeMedia(file: string): Promise<{ duration: number; hasAudio: boolean }> {
  const raw = await new Promise<string>((resolvePromise, reject) => {
    execFile(
      ffprobeExe(),
      ["-v", "error", "-show_entries", "format=duration", "-show_entries", "stream=codec_type", "-of", "json", file],
      { timeout: 60_000 },
      (error, stdout) => (error ? reject(error) : resolvePromise(stdout)),
    );
  });
  const parsed = JSON.parse(raw) as {
    format?: { duration?: string };
    streams?: { codec_type?: string }[];
  };
  return {
    duration: Number(parsed.format?.duration ?? "0") || 0,
    hasAudio: (parsed.streams ?? []).some((s) => s.codec_type === "audio"),
  };
}

async function findChapterClip(
  queries: string[],
  aspect: VideoAspect,
  skipUrls: Set<string> = new Set(),
): Promise<{
  buffer: Buffer;
  query: string;
  pexelsUrl: string;
  videographer?: string;
}> {
  const orientation = aspect === "9:16" ? "portrait" : "landscape";
  let lastError = `No ${orientation} stock video found for this chapter — try different words.`;
  for (const query of queries) {
    let videos;
    try {
      videos = await searchPexels(query, { orientation });
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      continue;
    }
    for (const video of videos) {
      if (skipUrls.has(video.url)) continue;
      const file = pickFile(video, { orientation });
      if (!file) continue;
      try {
        const buffer = await downloadPexelsFile(file.link);
        return { buffer, query, pexelsUrl: video.url, videographer: video.user?.name };
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
  }
  throw new Error(lastError);
}

/** Build the video half of a chapter filter graph (the part before grade /
 *  fades / captions). Exported for unit tests.
 *
 *  xfade requires both inputs to share pixel format, dimensions, framerate
 *  AND timebase — two Pexels clips routinely differ (e.g. 30fps vs 25fps),
 *  which ffmpeg rejects with "First input link main timebase (1/30000) do
 *  not match the corresponding second input link xfade timebase (1/25)".
 *  The `fps=30,format=yuv420p,settb=AVTB` tail normalizes both legs so the
 *  blend always configures. Transition length is clamped so offset stays
 *  >= 0 even on short chapters. */
export function buildChapterVideoFilter(
  frameW: number,
  frameH: number,
  segSeconds: number,
  transition: string,
  transitionSeconds: number,
): { filter: string; transitionUsed: number; offsetUsed: number } {
  // Both legs normalized: scale/crop → square pixels → CFR 30 → yuv420p →
  // common timebase → trim → zero-based timestamps.
  const baseVf = `scale=${frameW}:${frameH}:force_original_aspect_ratio=increase,crop=${frameW}:${frameH},setsar=1,fps=30,format=yuv420p,settb=AVTB`;
  const halfA = segSeconds / 2;
  // Clamp: xfade duration must fit inside BOTH legs and leave offset >= 0.
  const t = Math.min(
    Math.max(0.2, transitionSeconds),
    Math.max(0.2, halfA - 0.2),
    Math.max(0.2, segSeconds - halfA - 0.2),
  );
  const offset = Math.max(0, halfA - t);
  const filter =
    `[0:v]${baseVf},trim=duration=${halfA.toFixed(2)},setpts=PTS-STARTPTS[a];` +
    `[1:v]${baseVf},trim=duration=${(segSeconds - halfA + t).toFixed(2)},setpts=PTS-STARTPTS[b];` +
    `[a][b]xfade=transition=${transition}:duration=${t.toFixed(2)}:offset=${offset.toFixed(2)}[x];`;
  return { filter, transitionUsed: t, offsetUsed: offset };
}

/** True when an ffmpeg chapter failure is the xfade timebase/format mismatch
 *  (retryable via the single-clip fallback). Exported for unit tests. */
export function isXfadeFailure(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("xfade") ||
    (lower.includes("timebase") && lower.includes("do not match")) ||
    lower.includes("failed to configure output pad")
  );
}

export async function renderYoutubeVideo(
  organizationId: string,
  prompt: string,
  targetMinutes: number,
  opts: { platform?: VideoPlatform; videoType?: VideoType } = {},
): Promise<YoutubeVideoResult> {
  const platform: VideoPlatform = opts.platform ?? "youtube";
  const videoType: VideoType = opts.videoType ?? "FACELESS";
  const aspect = aspectForPlatform(platform);
  const vertical = aspect === "9:16";
  const frameW = vertical ? 1080 : 1920;
  const frameH = vertical ? 1920 : 1080;
  const minutes = Math.min(5, Math.max(1, Math.round(targetMinutes)));
  const plan = await planYoutube(organizationId, prompt, minutes, platform, videoType);
  // One narrator for the whole video: pick once here and hand the same
  // voice to every chapter, so each request sounds different but each
  // video stays consistent.
  const geminiVoice = pickGeminiVoice();
  const dir = await mkdtemp(join(tmpdir(), "youtube-video-"));
  try {
    // Voice + footage for every chapter in parallel; rendering stays
    // sequential (ffmpeg is CPU-bound).
    // Style preset: grade, music, cut pace + transition all key off the
    // picked Video Studio style so different styles LOOK different.
    const preset = VIDEO_RENDER_PRESETS[videoType];
    // Footage for every chapter downloads in parallel (independent hosts).
    // TTS runs SEQUENTIALLY on purpose: one chapter at a time stays inside
    // API rate limits and keeps failures attributable per chapter.
    const withFootage = await Promise.all(
      plan.chapters.map(async (chapter, index) => {
        const queries = chapter.queries.length > 0 ? chapter.queries : [prompt.slice(0, 60)];
        const clip = await findChapterClip(queries, aspect);
        // Second, DIFFERENT clip for the mid-chapter cut — only for styles
        // whose preset actually cuts; single-shot styles skip the download.
        const clip2 = preset.cuts
          ? await findChapterClip(queries, aspect, new Set([clip.pexelsUrl])).catch(() => null)
          : null;
        return { chapter, index, clip, clip2 };
      }),
    );
    // Voice every chapter in order. When the TTS service is unreachable
    // (network down, Microsoft throttling the unofficial endpoint), the
    // FIRST failure flips the whole render to silent chapters (estimated
    // timing, title cards, no voiceover) instead of failing the video —
    // and remaining chapters skip TTS outright instead of waiting out
    // doomed retries. A voice-name problem still retries the fallback
    // voice once before going silent.
    let ttsDownReason: string | null = null;
    let voiceUsed: string | null = null;
    const prepared: {
      chapter: YoutubeChapter;
      index: number;
      tts: { audioPath: string; words: TtsWord[]; voice: string } | null;
      clip: Awaited<ReturnType<typeof findChapterClip>>;
      clip2: Awaited<ReturnType<typeof findChapterClip>> | null;
    }[] = [];
    for (const entry of withFootage) {
      if (ttsDownReason) {
        prepared.push({ ...entry, tts: null });
        continue;
      }
      try {
        prepared.push({ ...entry, tts: await runChapterTts(dir, entry.index, geminiVoice, entry.chapter.narration) });
        voiceUsed = geminiVoice;
      } catch (primaryError) {
        const primaryMessage = primaryError instanceof Error ? primaryError.message : String(primaryError);
        if (!isTtsUnavailable(primaryMessage)) {
          // Voice-specific failure (not an outage): one retry with a
          // different narrator before giving up to silent chapters.
          let retryVoice = pickGeminiVoice();
          if (retryVoice === geminiVoice) retryVoice = pickGeminiVoice();
          try {
            prepared.push({ ...entry, tts: await runChapterTts(dir, entry.index, retryVoice, entry.chapter.narration) });
            voiceUsed = retryVoice;
            continue;
          } catch (fallbackError) {
            const fallbackMessage = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
            ttsDownReason = fallbackMessage;
          }
        } else {
          ttsDownReason = primaryMessage;
        }
        console.log(`[youtube-video] TTS unavailable, rendering silent chapters: ${(ttsDownReason ?? "").slice(0, 220)}`);
        prepared.push({ ...entry, tts: null });
      }
    }

    const segmentFiles: string[] = [];
    const chapters: YoutubeRenderChapter[] = [];
    let cursorSeconds = 0;

    // Probe once: minimal ffmpeg builds without libx264 fail with
    // "Unrecognized option 'preset'", and builds without libass fail with
    // "No such filter: 'ass'". The probed encoder args + caption fallback
    // below keep the render working on any build.
    const encoder = await probeVideoEncoder();
    const subFilter = await probeSubtitleFilter();
    const encodeArgs = videoEncoderArgs(encoder, 23);
    if (!subFilter) {
      console.log(
        "[youtube-video] no ass/subtitles filter — rendering voice + footage without burned captions",
      );
    }

    // Soft ambient bed under the voiceover — skipped entirely for styles
    // that call for raw audio (UGC).
    const hasMusic =
      preset.musicVolume > 0 &&
      (await new Promise<boolean>((resolvePromise) => {
      execFile(
        ffmpegExe(),
        [
          "-y", "-v", "error",
          "-f", "lavfi",
          "-i",
          "aevalsrc=0.10*sin(2*PI*261.63*t)+0.06*sin(2*PI*329.63*t)+0.05*sin(2*PI*392.00*t)+0.03*sin(2*PI*523.25*t):s=44100:d=600",
          "-filter:a",
          "lowpass=f=900, volume=0.35",
          "-c:a", "libmp3lame", "-b:a", "96k",
          join(dir, "music.mp3"),
        ],
        { timeout: 120_000, cwd: dir },
        (error, _stdout, stderr) => {
          if (error) console.log(`[youtube-video] music bed skipped: ${(stderr || error.message).toString().slice(0,200)}`);
          resolvePromise(!error);
        },
      );
    }));

    for (const { chapter, index, tts, clip, clip2 } of prepared) {
      // Silent chapters (TTS was unreachable) get estimated timing from the
      // narration word count; karaoke gets no words so only the chapter
      // title card is burned.
      const lastWord = tts?.words[tts.words.length - 1];
      const segSeconds = tts
        ? Math.max(4, ((lastWord?.endMs ?? 0) + LEAD_IN_MS + 900) / 1000)
        : estimatedChapterSeconds(chapter.narration);
      await writeFile(join(dir, `subs-${index}.ass`), buildChapterAss(tts?.words ?? [], tts ? LEAD_IN_MS : 0, chapter.title, aspect, preset.captions), "utf-8");
      const clipPath = join(dir, `clip-${index}.mp4`);
      await writeFile(clipPath, clip.buffer);
      const clipInfo = await probeMedia(clipPath);
      const loops =
        clipInfo.duration > 0 && clipInfo.duration < segSeconds
          ? Math.min(12, Math.ceil(segSeconds / clipInfo.duration))
          : 0;

      let clip2Path: string | null = null;
      let clip2Info: { duration: number; hasAudio: boolean } | null = null;
      const useCut = clip2 !== null && segSeconds >= preset.minCutSeconds;
      if (useCut && clip2) {
        clip2Path = join(dir, `clip2-${index}.mp4`);
        await writeFile(clip2Path, clip2.buffer);
        clip2Info = await probeMedia(clip2Path);
      }

      const segOut = join(dir, `seg-${index}.mp4`);
      const args = ["-y", "-v", "error"];
      if (loops > 0) args.push("-stream_loop", String(loops));
      args.push("-i", clipPath);
      if (useCut && clip2Path) {
        const l2 = clip2Info && clip2Info.duration > 0 && clip2Info.duration < segSeconds
          ? Math.min(12, Math.ceil(segSeconds / clip2Info.duration))
          : 0;
        if (l2 > 0) args.push("-stream_loop", String(l2));
        args.push("-i", clip2Path);
      }
      if (tts) args.push("-i", join(dir, `voice-${index}.mp3`));
      else args.push("-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo");
      if (hasMusic) args.push("-i", join(dir, "music.mp3"));
      // NOTE: relative subtitle filename (like the viral engine) — an absolute
      // Windows path carries a drive-letter colon that the ass filter
      // misparses as its :original_size option. cwd is `dir` (see exec below).
      const singleVf = `scale=${frameW}:${frameH}:force_original_aspect_ratio=increase,crop=${frameW}:${frameH},setsar=1,fps=30,format=yuv420p,settb=AVTB`;
      const buildParts = (withCut: boolean): string[] => {
        const parts: string[] = [];
        if (withCut && clip2Path) {
          // Two clips crossfaded at the midpoint = no "one shot on loop";
          // transition + length come from the style preset. Both legs are
          // fps/timebase-normalized inside buildChapterVideoFilter so mixed
          // Pexels sources (25fps + 30fps) still blend.
          const { filter } = buildChapterVideoFilter(
            frameW,
            frameH,
            segSeconds,
            preset.transition,
            preset.transitionSeconds,
          );
          parts.push(filter);
        } else {
          parts.push(`[0:v]${singleVf}[x];`);
        }
        return parts;
      };
      const voiceIdxPlain = 1;
      const musicIdxPlain = 2;
      const voiceIdxCut = 2;
      const musicIdxCut = 3;
      const assFilter =
        subFilter === "ass"
          ? `ass=subs-${index}.ass`
          : subFilter === "subtitles"
            ? `subtitles=subs-${index}.ass`
            : null;
      // Grade comes from the style preset — empty means the raw, unpolished
      // look (UGC) and we skip straight to fades + captions.
      const gradeChain = preset.grade ? `${preset.grade},` : "";
      const tailFilter = (voiceIdx: number, musicIdx: number): string[] => [
        `[x]${gradeChain}fade=t=in:st=0:d=0.4,fade=t=out:st=${Math.max(0.5, segSeconds - 0.4).toFixed(2)}:d=0.4${assFilter ? `,${assFilter}` : ""}[v];`,
        // Silent chapters feed generated silence through the same pad/mix
        // chain so every segment keeps an identical audio track.
        tts ? `[${voiceIdx}:a]adelay=400|400,apad[vo];` : `[${voiceIdx}:a]apad[vo];`,
        hasMusic ? `[${musicIdx}:a]volume=${preset.musicVolume}[mu];` : "",
        hasMusic
          ? `[vo][mu]amix=inputs=2:duration=longest:dropout_transition=0[a]`
          : `[vo]acopy[a]`,
      ];
      const tailArgs = [
        "-t",
        segSeconds.toFixed(2),
        ...encodeArgs,
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        // Force identical audio params on every segment: voiced chapters
        // (edge-tts mp3, often mono) and silent ones (stereo nullsrc) must
        // concat with `-c copy` without stream mismatches.
        "-ac",
        "2",
        "-ar",
        "44100",
        "-movflags",
        "+faststart",
        segOut,
      ];
      const runFilter = (filterGraph: string): Promise<void> =>
        new Promise<void>((resolvePromise, reject) => {
          execFile(
            ffmpegExe(),
            [...args, "-filter_complex", filterGraph, "-map", "[v]", "-map", "[a]", ...tailArgs],
            { timeout: 900_000, cwd: dir },
            (error, _stdout, stderr) => {
              if (error) {
                reject(new Error((stderr || error.message).toString().slice(0, 400)));
              } else {
                resolvePromise();
              }
            },
          );
        });
      try {
        const parts =
          useCut && clip2Path
            ? [...buildParts(true), ...tailFilter(voiceIdxCut, musicIdxCut)]
            : [...buildParts(false), ...tailFilter(voiceIdxPlain, musicIdxPlain)];
        await runFilter(parts.join(""));
      } catch (firstError) {
        const firstMessage = firstError instanceof Error ? firstError.message : String(firstError);
        // xfade/timebase mismatch (mixed-fps Pexels sources on an old filter
        // graph, or any residual blend failure): fall back to the single-clip
        // path for THIS chapter — one plain cut instead of a failed video.
        // Anything else still fails loudly.
        if (useCut && clip2Path && isXfadeFailure(firstMessage)) {
          console.log(`[youtube-video] chapter ${index + 1} xfade failed, retrying without transition: ${firstMessage.slice(0, 160)}`);
          try {
            await runFilter([...buildParts(false), ...tailFilter(voiceIdxPlain, musicIdxPlain)].join(""));
          } catch (fallbackError) {
            const fallbackMessage = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
            throw new Error(`Chapter ${index + 1} render failed: ${fallbackMessage.slice(0, 400)}`);
          }
        } else {
          throw new Error(`Chapter ${index + 1} render failed: ${firstMessage.slice(0, 400)}`);
        }
      }

      segmentFiles.push(segOut);
      chapters.push({
        title: chapter.title,
        startSeconds: Math.round(cursorSeconds),
        durationSeconds: segSeconds,
        pexelsUrl: clip.pexelsUrl,
        videographer: clip.videographer,
      });
      cursorSeconds += segSeconds;
    }

    // Concatenate identical segments (stream copy — fast, no quality loss).
    const listPath = join(dir, "segments.txt");
    await writeFile(
      listPath,
      segmentFiles.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n"),
      "utf-8",
    );
    await new Promise<void>((resolvePromise, reject) => {
      execFile(
        ffmpegExe(),
        ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", "-movflags", "+faststart", "final.mp4"],
        { timeout: 300_000, cwd: dir },
        (error, _stdout, stderr) => {
          if (error) {
            reject(new Error(`Final assembly failed: ${(stderr || error.message).toString().slice(0, 400)}`));
          } else {
            resolvePromise();
          }
        },
      );
    });

    const videoBytes = await readFile(join(dir, "final.mp4"));
    if (videoBytes.length === 0) throw new Error("Rendered video is empty");
    console.log(
      `[youtube-video] ok platform=${platform} videoType=${videoType} aspect=${aspect} lang=${plan.lang} voice=${voiceUsed ?? "none(silent)"} chapters=${chapters.length} ` +
        `total=${cursorSeconds.toFixed(1)}s bytes=${videoBytes.length}` +
        (ttsDownReason ? ` voiceFailed=${ttsDownReason.slice(0, 160)}` : ""),
    );
    return {
      ok: true,
      videoBytes,
      title: plan.title,
      description: plan.description,
      hashtags: plan.hashtags,
      chapters,
      durationSeconds: cursorSeconds,
      platform,
      videoType,
      aspectRatio: aspect,
      voiceLang: plan.lang,
      voice: voiceUsed ?? undefined,
      voiceFailed: ttsDownReason,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: "YOUTUBE_RENDER_FAILED", message };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
