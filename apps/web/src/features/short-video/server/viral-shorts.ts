import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";import { z } from "zod";
import { hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import { getMeteredGateway } from "@/server/ai/ai-gateway";
import { estimateWordTimings, synthesizeGeminiSpeech } from "@/features/short-video/server/gemini-tts";
import { downloadPexelsFile, pickFile, searchPexels } from "@/features/short-video/server/pexels-shorts";
import {
  ffmpegExe,
  ffprobeExe,
  probeFfmpegCaps,
  videoEncoderArgs as encoderArgs,
} from "@/features/short-video/server/ffmpeg-encoder";

// ─── Local viral-short engine (no MCP server needed) ────────────────────────
// Renders a TikTok-style vertical video from a text prompt:
//   1. Gemini writes a voiceover script IN THE USER'S LANGUAGE (+ Pexels
//      search queries, caption, hashtags). The caption/title is derived FROM
//      the finished narration, not the raw brief.
//   2. Several distinct Pexels portrait clips (one per ~10s scene, up to 6)
//      are stitched scene-by-scene so a reel never loops a single clip.
//   3. Gemini native TTS voices the script (30+ languages from the text
//      itself) and returns measured audio length; word timings are estimated
//      evenly across it (see gemini-tts.ts — no boundary stream exists).
//   4. ffmpeg burns TikTok-style captions (current word highlighted yellow,
//      rest white, bold, centered) and mixes the voiceover over the footage.
//      Voiceover and burned captions are independent toggles (opts).
//
// Any step can fail soft — the caller then falls back to a plain stock clip.

export interface ViralShortOptions {
  /** Default true — when false, render a silent multi-clip montage. */
  voiceover?: boolean;
  /** Default true — when false, skip burning word captions (voice still mixed). */
  captions?: boolean;
}

export interface ViralShortResult {
  ok: boolean;
  videoBytes?: Buffer;
  caption?: string | null;
  hashtags?: string[];
  /** AI voiceover narration (speakable script, user's language). Stored so the
   *  title/caption visibly follows the voiceover. */
  narration?: string | null;
  query?: string;
  queries?: string[];
  pexelsUrl?: string;
  videographer?: string;
  voiceLang?: string;
  voice?: string;
  /** How many distinct stock scenes were stitched. */
  scenes?: number;
  /** Actual rendered length in seconds (honors the requested duration ±1.5s). */
  actualDurationSeconds?: number;
  /** False when ffmpeg has no ass/subtitles filter — voice is mixed but word
   *  captions could not be burned. The caller can surface an upgrade hint. */
  captionsBurned?: boolean;
  error?: string;
  message?: string;
}

/** Language → default voice. These select the narration language (and are
 *  reported in logs/meta); the audio itself is synthesized by Gemini TTS,
 *  which speaks the narration's own language — see gemini-tts.ts. */
const VOICE_FOR_LANG: Record<string, string> = {
  en: "en-US-AriaNeural",
  // Saudi voice: Gulf-dialect-friendly, newer high-quality model — the best
  // default for Arabic reels (Gulf audience). Egyptian fallback below.
  ar: "ar-SA-ZariyahNeural",
  es: "es-ES-ElviraNeural",
  fr: "fr-FR-DeniseNeural",
  de: "de-DE-KatjaNeural",
  it: "it-IT-ElsaNeural",
  pt: "pt-BR-FranciscaNeural",
  nl: "nl-NL-ColetteNeural",
  ru: "ru-RU-SvetlanaNeural",
  tr: "tr-TR-EmelNeural",
  hi: "hi-IN-SwaraNeural",
  ur: "ur-PK-UzmaNeural",
  zh: "zh-CN-XiaoxiaoNeural",
};
const FALLBACK_VOICE = "en-US-AriaNeural";

/** Same-language retry voices before falling back to English. */
const VOICE_FALLBACKS: Record<string, string[]> = {
  "ar-SA-ZariyahNeural": ["ar-EG-SalmaNeural", "ar-AE-FatimaNeural"],
  "ar-EG-SalmaNeural": ["ar-SA-ZariyahNeural"],
  "hi-IN-SwaraNeural": ["ur-PK-UzmaNeural"],
  "ur-PK-UzmaNeural": ["hi-IN-SwaraNeural"],
};

export function voiceForLang(lang: string): string {
  const prefix = lang.toLowerCase().split("-")[0] ?? "";
  return VOICE_FOR_LANG[prefix] ?? FALLBACK_VOICE;
}

const ViralPlanSchema = z.object({
  lang: z.string().min(2).max(12),
  narration: z.string().min(10).max(1200),
  queries: z.array(z.string()).min(1).max(6),
  caption: z.string().nullable(),
  hashtags: z.array(z.string()).max(8),
});

interface ViralPlan {
  lang: string;
  narration: string;
  queries: string[];
  caption: string | null;
  hashtags: string[];
}

const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

/** When the brief is Arabic, the plan must never come back en-US — that
 *  yields an English voice trying to read Arabic. Force ar-SA, and if the
 *  LLM wrote the narration in English, fall back to the brief itself. */
function enforceArabic(plan: ViralPlan, brief: string): ViralPlan {
  if (!ARABIC_RE.test(brief)) return plan;
  const narrationIsArabic = ARABIC_RE.test(plan.narration);
  return {
    ...plan,
    lang: /^ar/i.test(plan.lang) ? plan.lang : "ar-SA",
    narration: narrationIsArabic
      ? plan.narration
      : brief.replace(/\s+/g, " ").trim().slice(0, 1200),
  };
}

async function planViral(
  organizationId: string,
  prompt: string,
  durationSeconds: number,
): Promise<ViralPlan> {
  const targetWords = Math.max(12, Math.min(130, Math.round(durationSeconds * 2.3)));
  const brief = prompt.slice(0, 1000);
  // One distinct visual per ~10s scene so the reel stitches many scenes.
  const wantQueries = Math.min(6, Math.max(2, Math.ceil(durationSeconds / 10)));
  const fallbackQueries = (base: string[]): string[] => {
    const out = base.filter(Boolean).slice(0, wantQueries);
    const generics = ["city lifestyle", "happy people", "business man", "modern office", "street food", "sunset travel"];
    for (const g of generics) {
      if (out.length >= wantQueries) break;
      if (!out.includes(g)) out.push(g);
    }
    return out.slice(0, wantQueries);
  };
  if (!hasLLMProviderConfigured()) {
    const words = brief.split(/\s+/).filter(Boolean);
    return enforceArabic(
      {
        lang: "en-US",
        narration: words.slice(0, targetWords).join(" "),
        queries: fallbackQueries([words.slice(0, 3).join(" ") || brief.slice(0, 60)]),
        caption: null,
        hashtags: [],
      },
      brief,
    );
  }
  try {
    const gateway = getMeteredGateway({
      organizationId,
      feature: "reels/ai-shorts",
      step: "viral-plan",
      lite: true,
    });
    const raw = (await gateway.generateStructuredOutput(
      [
        "You are a viral TikTok/Reels writer. Think step by step, then output JSON only.",
        `Detect the brief's language and write EVERYTHING (narration, caption) in that same language. Report it as BCP-47 in "lang" (e.g. en-US, ar-EG, es-ES, fr-FR).`,
        `Step 1 — best voiceover: pick the strongest angle for this brief (hook in first 5 words, 1 bold promise, 2-3 punchy proof lines, 1 CTA last). The narration is spoken at pace and must fit ~${durationSeconds}s: about ${targetWords} words, short speakable sentences, no stage directions, no quotes, plain speakable text only.`,
        `Step 2 — title follows voiceover: write ONE punchy caption (≤120 chars) that summarizes the finished narration above — not the raw brief — in the same language (or null). Plus up to 8 lowercase hashtags without #.`,
        `Step 3 — multi-scene visuals: return ${wantQueries} DISTINCT short Pexels video search queries (2-4 concrete visual English keywords each, e.g. "barista pouring latte art", "morning cafe crowd", "coffee beans closeup") — one per ~10s scene, no repeats, no abstract words.`,
        "Return JSON: { lang, narration, queries, caption, hashtags }",
        "Brief: " + brief,
      ].join("\n"),
      ViralPlanSchema,
    )) as z.infer<typeof ViralPlanSchema>;
    const plan = ViralPlanSchema.parse(raw);
    const queries = fallbackQueries(plan.queries.map((q) => q.trim()).filter(Boolean));
    return enforceArabic(
      {
        lang: plan.lang.trim() || "en-US",
        narration: plan.narration.replace(/\s+/g, " ").trim(),
        queries,
        caption: plan.caption,
        hashtags: plan.hashtags.map((h) => h.replace(/^#/, "").toLowerCase()),
      },
      brief,
    );
  } catch {
    const words = brief.split(/\s+/).filter(Boolean);
    return enforceArabic(
      {
        lang: "en-US",
        narration: words.slice(0, targetWords).join(" "),
        queries: fallbackQueries([words.slice(0, 3).join(" ") || brief.slice(0, 60)]),
        caption: null,
        hashtags: [],
      },
      brief,
    );
  }
}

interface TtsWord {
  text: string;
  startMs: number;
  endMs: number;
}

async function runTts(
  dir: string,
  voice: string,
  narration: string,
  rate?: string,
): Promise<{ audioPath: string; words: TtsWord[]; voice: string }> {
  // Voiceover runs on Gemini native TTS (see gemini-tts.ts). The `voice`
  // argument is an edge-style language selector ("en-US-AriaNeural") kept
  // for the retry loop + logging below — Gemini speaks the narration's own
  // language regardless. `rate` is accepted for signature compatibility and
  // ignored (Gemini has no rate parameter).
  void rate;
  const audioPath = join(dir, "voice.mp3");
  const { wav, durationMs, voice: usedVoice } = await synthesizeGeminiSpeech(narration, { voice });
  // WAV bytes under an .mp3 name: ffmpeg probes content, not extension, and
  // the render args below reference this literal path.
  await writeFile(audioPath, wav);
  const words = estimateWordTimings(narration, durationMs);
  if (words.length === 0) throw new Error("TTS returned no word timings");
  return { audioPath, words, voice: usedVoice };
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

/**
 * TikTok word-pop captions: 2–3 words per centered line; words light up
 * yellow in speech order while upcoming words stay white. Rendered with ASS
 * karaoke ({\k}) tags — a single dialogue per line — because karaoke keeps
 * the logical word order intact for RTL scripts (Arabic, Hebrew, Urdu),
 * where splitting words with inline color overrides scrambles the display.
 * Style PrimaryColour (yellow) = sung, SecondaryColour (white) = upcoming.
 */
function buildAss(words: TtsWord[], leadInMs: number): string {
  const shifted = words.map((w) => ({
    text: w.text,
    start: w.startMs + leadInMs,
    end: w.endMs + leadInMs,
  }));
  const lines: { words: { text: string; start: number; end: number }[] }[] = [];
  let current: { text: string; start: number; end: number }[] = [];
  for (const w of shifted) {
    current.push(w);
    if (current.length >= 3) {
      lines.push({ words: current });
      current = [];
    }
  }
  if (current.length > 0) {
    if (lines.length > 0 && current.length === 1) {
      lines[lines.length - 1]?.words.push(...current);
    } else {
      lines.push({ words: current });
    }
  }

  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: 1080",
    "PlayResY: 1920",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    "Style: TikTok,Arial,76,&H0000FFFF,&H00FFFFFF,&H80000000,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,5,40,40,160,1",
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  const toCs = (ms: number): number => Math.max(0, Math.round(ms / 10));
  const events: string[] = [];
  for (const line of lines) {
    const first = line.words[0];
    const last = line.words[line.words.length - 1];
    if (!first || !last) continue;
    const start = Math.max(0, first.start - 60);
    const end = last.end + 180;
    // Karaoke windows accumulate from the event start: an empty {\k} gap
    // syllable covers inter-word silence so words light up exactly on speech.
    let cursor = start;
    const parts: string[] = [];
    for (const w of line.words) {
      const gap = toCs(w.start - cursor);
      const dur = Math.max(1, toCs(w.end - Math.max(cursor, w.start)));
      if (gap > 0) parts.push(`{\\k${gap}}`);
      parts.push(`{\\k${dur}}${escapeAss(w.text)}`);
      cursor = Math.max(cursor, w.start) + dur * 10;
    }
    events.push(`Dialogue: 0,${assTimestamp(start)},${assTimestamp(end)},TikTok,,0,0,0,,${parts.join(" ")}`);
  }
  return [...header, ...events].join("\n");
}

async function probeMedia(file: string): Promise<{ duration: number; hasAudio: boolean }> {
  const raw = await new Promise<string>((resolvePromise, reject) => {
    execFile(
      ffprobeExe(),
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-show_entries",
        "stream=codec_type",
        "-of",
        "json",
        file,
      ],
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

function runFfmpeg(args: string[], cwd: string, timeoutMs = 300_000): Promise<void> {
  return new Promise<void>((resolvePromise, reject) => {
    execFile(ffmpegExe(), args, { timeout: timeoutMs, cwd }, (error, _stdout, stderr) => {
      if (error) reject(new Error(`Video render failed: ${(stderr || error.message).toString().slice(0, 400)}`));
      else resolvePromise();
    });
  });
}

interface FoundClip {
  buffer: Buffer;
  query: string;
  pexelsUrl: string;
  videographer?: string;
}

/** Collect up to `count` DISTINCT stock clips (one per scene). Falls back to
 *  generic English queries so Arabic briefs still find footage. */
async function findClipBuffers(queries: string[], count: number): Promise<FoundClip[]> {
  const genericFallbacks = ["city lifestyle", "happy people", "business man", "modern office", "street food", "sunset travel"];
  const allQueries = [...queries];
  for (const g of genericFallbacks) {
    if (!allQueries.includes(g)) allQueries.push(g);
  }
  const found: FoundClip[] = [];
  const seen = new Set<number | string>();
  let lastError = "No portrait stock video found for this brief — try different words.";
  for (const query of allQueries) {
    if (found.length >= count) break;
    let videos;
    try {
      videos = await searchPexels(query);
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      continue;
    }
    for (const video of videos) {
      if (found.length >= count) break;
      const key = (video as { id?: number }).id ?? video.url;
      if (seen.has(key)) continue;
      const file = pickFile(video);
      if (!file) continue;
      try {
        const buffer = await downloadPexelsFile(file.link);
        seen.add(key);
        found.push({ buffer, query, pexelsUrl: video.url, videographer: video.user?.name });
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
  }
  if (found.length === 0) throw new Error(lastError);
  return found;
}

/** Back-compat single-clip helper (used only as a last-resort fallback). */
async function findClipBuffer(queries: string[]): Promise<FoundClip> {
  const clips = await findClipBuffers(queries, 1);
  const first = clips[0];
  if (!first) throw new Error("No portrait stock video found.");
  return first;
}

const LEAD_IN_MS = 400;

export async function renderViralShort(
  organizationId: string,
  prompt: string,
  durationSeconds: number,
  opts: ViralShortOptions = {},
): Promise<ViralShortResult> {
  const wantVoiceover = opts.voiceover !== false;
  const wantCaptions = opts.captions !== false;
  const plan = await planViral(organizationId, prompt, durationSeconds);
  const voice = voiceForLang(plan.lang);
  // One distinct scene per ~10s (min 2 so a 15s reel never loops one clip).
  const cappedRequest = Math.min(60, Math.max(3, durationSeconds));
  const sceneCount = Math.min(6, Math.max(2, Math.ceil(cappedRequest / 10)));
  const dir = await mkdtemp(join(tmpdir(), "viral-short-"));
  try {
    const caps = await probeFfmpegCaps();
    const ttsWithFallback = async (): Promise<{ audioPath: string; words: TtsWord[]; usedVoice: string } | null> => {
      if (!wantVoiceover) return null;
      try {
        const r = await runTts(dir, voice, plan.narration);
        return { ...r, usedVoice: r.voice };
      } catch (primaryError) {
        // Same-language retry first (e.g. Saudi → Egyptian Arabic keeps the
        // narration in Arabic); English fallback only as a last resort.
        // Diagnostics keep the PRIMARY error — the fallbacks failing too just
        // means the TTS service is down, not the voice.
        for (const alt of VOICE_FALLBACKS[voice] ?? []) {
          try {
            const retry = await runTts(dir, alt, plan.narration);
            console.log(`[viral-short] TTS voice ${voice} failed, using ${retry.voice}`);
            return { ...retry, usedVoice: retry.voice };
          } catch {
            // try next
          }
        }
        if (voice !== FALLBACK_VOICE) {
          try {
            const retry = await runTts(dir, FALLBACK_VOICE, plan.narration);
            console.log(`[viral-short] TTS voices for ${plan.lang} failed, using ${retry.voice}`);
            return { ...retry, usedVoice: retry.voice };
          } catch {
            // fall through to the primary error below
          }
        }
        throw primaryError;
      }
    };
    const [tts, clips] = await Promise.all([
      ttsWithFallback(),
      findClipBuffers(plan.queries, sceneCount),
    ]);

    const lastWord = tts?.words[tts.words.length - 1];
    // Word timings are milliseconds — convert to seconds BEFORE clamping.
    const narrationSeconds = tts && lastWord ? ((lastWord.endMs ?? 0) + LEAD_IN_MS + 700) / 1000 : 0;
    // Honor the requested length within ±1.5s: when the voiceover fits, the
    // video is EXACTLY the requested duration (apad pads the tail). Arabic
    // speaks slower (~1.2 words/s vs ~2.3 for English), so its narration often
    // overflows — fit it with atempo (≤1.4x stays natural) instead of
    // extending the video. Only extreme overflow extends the total.
    // Silent montages (no voice) render exactly the requested length.
    let total = cappedRequest;
    let tempo = 1;
    let assWords: TtsWord[] = tts?.words ?? [];
    if (tts && narrationSeconds > cappedRequest + 1.5) {
      const fit = narrationSeconds / cappedRequest;
      if (fit <= 1.4) {
        tempo = fit;
        const scale = 1 / tempo;
        assWords = tts.words.map((w) => ({
          text: w.text,
          startMs: Math.round((w.startMs + LEAD_IN_MS) * scale),
          endMs: Math.round((w.endMs + LEAD_IN_MS) * scale),
        }));
      } else {
        total = Math.min(65, narrationSeconds);
      }
    }
    // Word captions need voice timings — voice-off means nothing to burn.
    const captionsBurned = wantCaptions && tts !== null && caps.subFilter !== null;
    if (captionsBurned && tts) {
      await writeFile(
        join(dir, "subs.ass"),
        tempo === 1 ? buildAss(tts.words, LEAD_IN_MS) : buildAss(assWords, 0),
        "utf-8",
      );
    }

    // ── Multi-scene base: N distinct clips, each trimmed to total/N, ──
    // normalized to 1080x1920 (no audio — voice carries), then concatenated.
    // Any failure here falls back to the old single-clip loop so a render
    // never dies because one stock file misbehaves.
    const clipsUsed = Math.max(1, Math.min(clips.length, sceneCount));
    const segDur = total / clipsUsed;
    let baseReady = false;
    try {
      const picked = clips.slice(0, clipsUsed);
      for (let i = 0; i < picked.length; i++) {
        const rawPath = join(dir, `raw-${i}.mp4`);
        await writeFile(rawPath, picked[i].buffer);
        let rawDur = 0;
        try {
          rawDur = (await probeMedia(rawPath)).duration;
        } catch {
          rawDur = 0;
        }
        const segArgs = ["-y", "-v", "error"];
        if (rawDur > 0 && rawDur < segDur) {
          segArgs.push("-stream_loop", String(Math.min(4, Math.ceil(segDur / rawDur))));
        }
        segArgs.push(
          "-ss", "0", "-i", `raw-${i}.mp4`,
          "-t", segDur.toFixed(2),
          "-vf", "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920",
          ...encoderArgs(caps.encoder),
          "-an",
          `seg-${i}.mp4`,
        );
        await runFfmpeg(segArgs, dir, 180_000);
      }
      const list = picked.map((_, i) => `file 'seg-${i}.mp4'`).join("\n");
      await writeFile(join(dir, "concat.txt"), list, "utf-8");
      await runFfmpeg(
        ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", "concat.txt", "-c", "copy", "base.mp4"],
        dir,
        120_000,
      );
      baseReady = true;
    } catch (error) {
      console.error("[viral-short] multi-scene stitch failed, falling back to single clip:", error instanceof Error ? error.message : String(error));
      baseReady = false;
    }

    const usedVoice = tts?.usedVoice ?? voice;
    const firstClip = clips[0] ?? null;

    if (baseReady) {
      const videoChain =
        caps.subFilter === "ass" && captionsBurned
          ? "[0:v]ass=subs.ass[v]"
          : caps.subFilter === "subtitles" && captionsBurned
            ? "[0:v]subtitles=subs.ass[v]"
            : "[0:v]copy[v]";
      const args = ["-y", "-v", "error", "-i", "base.mp4"];
      if (tts) args.push("-i", "voice.mp3");
      if (tts) {
        const audioChain = `[1:a]${tempo !== 1 ? `atempo=${tempo.toFixed(3)},` : ""}adelay=400|400,apad[a]`;
        args.push("-filter_complex", `${videoChain};${audioChain}`, "-map", "[v]", "-map", "[a]");
      } else {
        // Silent montage — keep the stitched video track only.
        args.push("-filter_complex", videoChain, "-map", "[v]");
      }
      args.push(
        "-t",
        total.toFixed(2),
        ...encoderArgs(caps.encoder),
        ...(tts ? ["-c:a", "aac", "-b:a", "128k"] : []),
        "-movflags",
        "+faststart",
        "out.mp4",
      );
      await runFfmpeg(args, dir);
      const videoBytes = await readFile(join(dir, "out.mp4"));
      if (videoBytes.length === 0) throw new Error("Rendered video is empty");
      console.log(
        `[viral-short] ok lang=${plan.lang} voice=${tts ? usedVoice : "none"} words=${tts?.words.length ?? 0} ` +
          `requested=${cappedRequest.toFixed(1)}s narration=${narrationSeconds.toFixed(1)}s tempo=${tempo.toFixed(2)} total=${total.toFixed(2)}s scenes=${clipsUsed} ` +
          `voice=${wantVoiceover} captions=${wantCaptions ? (captionsBurned ? "burned" : "off-unavailable") : "off"} encoder=${caps.encoder} bytes=${videoBytes.length}`,
      );
      return {
        ok: true,
        videoBytes,
        caption: plan.caption,
        narration: plan.narration,
        hashtags: plan.hashtags,
        query: firstClip?.query,
        queries: plan.queries,
        pexelsUrl: firstClip?.pexelsUrl,
        videographer: firstClip?.videographer,
        voiceLang: plan.lang,
        voice: tts ? usedVoice : undefined,
        scenes: clipsUsed,
        actualDurationSeconds: total,
        captionsBurned,
      };
    }

    // ── Fallback: single clip looped (previous behavior) ──
    const clip = firstClip ?? (await findClipBuffer(plan.queries));
    await writeFile(join(dir, "clip.mp4"), clip.buffer);
    const clipInfo = await probeMedia(join(dir, "clip.mp4"));
    const loops = clipInfo.duration > 0 && clipInfo.duration < total ? Math.min(10, Math.ceil(total / clipInfo.duration)) : 0;

    // All filtering in one -filter_complex (mixing -vf with -filter_complex
    // breaks on several Windows builds). Captions ride the video chain when
    // the filter exists and captions are wanted; otherwise the voice is still
    // mixed over the footage (or silent when voice is off).
    const fallbackVideoChain =
      caps.subFilter === "ass" && captionsBurned
        ? "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,ass=subs.ass[v]"
        : caps.subFilter === "subtitles" && captionsBurned
          ? "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,subtitles=subs.ass[v]"
          : "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920[v]";
    const fallbackArgs = ["-y", "-v", "error"];
    if (loops > 0) fallbackArgs.push("-stream_loop", String(loops));
    fallbackArgs.push("-i", "clip.mp4");
    if (tts) fallbackArgs.push("-i", "voice.mp3");
    if (tts) {
      const audioChain = clipInfo.hasAudio
        ? `[0:a]volume=0.25,apad[bg];[1:a]${tempo !== 1 ? `atempo=${tempo.toFixed(3)},` : ""}adelay=400|400,apad[vo];[bg][vo]amix=inputs=2:duration=longest:dropout_transition=0[a]`
        : `[1:a]${tempo !== 1 ? `atempo=${tempo.toFixed(3)},` : ""}adelay=400|400,apad[a]`;
      fallbackArgs.push("-filter_complex", `${fallbackVideoChain};${audioChain}`, "-map", "[v]", "-map", "[a]");
    } else {
      fallbackArgs.push("-filter_complex", fallbackVideoChain, "-map", "[v]");
      if (clipInfo.hasAudio) fallbackArgs.push("-map", "0:a?");
    }
    fallbackArgs.push(
      "-t",
      total.toFixed(2),
      ...encoderArgs(caps.encoder),
      ...(tts || clipInfo.hasAudio ? ["-c:a", "aac", "-b:a", "128k"] : []),
      "-movflags",
      "+faststart",
      "out.mp4",
    );
    await runFfmpeg(fallbackArgs, dir);

    const videoBytes = await readFile(join(dir, "out.mp4"));
    if (videoBytes.length === 0) throw new Error("Rendered video is empty");
    console.log(
      `[viral-short] ok (fallback single clip) lang=${plan.lang} voice=${tts ? usedVoice : "none"} words=${tts?.words.length ?? 0} ` +
        `requested=${cappedRequest.toFixed(1)}s narration=${narrationSeconds.toFixed(1)}s tempo=${tempo.toFixed(2)} total=${total.toFixed(2)}s loops=${loops} ` +
        `clipAudio=${clipInfo.hasAudio} encoder=${caps.encoder} captions=${captionsBurned} bytes=${videoBytes.length}`,
    );
    return {
      ok: true,
      videoBytes,
      caption: plan.caption,
      narration: plan.narration,
      hashtags: plan.hashtags,
      query: clip.query,
      queries: plan.queries,
      pexelsUrl: clip.pexelsUrl,
      videographer: clip.videographer,
      voiceLang: plan.lang,
      voice: tts ? usedVoice : undefined,
      scenes: 1,
      actualDurationSeconds: total,
      captionsBurned,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: "VIRAL_RENDER_FAILED", message };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
