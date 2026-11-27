// ─── Gemini native speech synthesis (TTS backend) ────────────────────────────
// Replaces edge-tts, whose unofficial Microsoft endpoint is blocked
// server-side (HTTP 403 on the websocket handshake — every voice fails, not
// just one). Gemini's official `generateContent` AUDIO modality needs only
// the existing GEMINI_API_KEY and speaks 30+ languages from the text itself.
//
// What Gemini does NOT give us: word-boundary timings. edge-tts streamed
// per-word start/end marks that drove TikTok karaoke captions; Gemini
// returns one audio blob. Callers that need timings use
// `estimateWordTimings` (even split across the measured duration) —
// captions still progress with the voice, just uniformly instead of
// word-locked. No silent-network-call surprises: failures throw with a
// `TTS_UNAVAILABLE:` prefix so renderers degrade to silent cuts.

export const GEMINI_TTS_DEFAULT_MODEL = "gemini-2.5-flash-preview-tts";
export const GEMINI_TTS_DEFAULT_VOICE = "Kore";

/** Rotation pool — one is picked at random per render so repeated requests
 *  don't all sound like the same narrator. Explicit config still wins. */
const VOICE_POOL = [
  "Kore",
  "Charon",
  "Fenrir",
  "Puck",
  "Aoede",
  "Callirrhoe",
  "Autonoe",
  "Enceladus",
  "Iapetus",
  "Umbriel",
];

/** Random voice from the pool. Call ONCE per render and reuse it for every
 *  chapter/segment so a single video keeps one narrator. */
export function pickGeminiVoice(): string {
  return VOICE_POOL[Math.floor(Math.random() * VOICE_POOL.length)] ?? GEMINI_TTS_DEFAULT_VOICE;
}
const KNOWN_VOICES = new Set(
  "Kore,Charon,Fenrir,Puck,Aoede,Callirrhoe,Autonoe,Enceladus,Iapetus,Umbriel,Algieba,Despina,Erinome,Algenib,Rasalgethi,Laomedeia,Alnilam,Schedar,Gacrux,Pulcherrima,Achird,Zubenelgenubi,Vindemiatrix,Sadachbia,Sadaltager,Sulafat".split(
    ",",
  ),
);

export interface TtsWord {
  text: string;
  startMs: number;
  endMs: number;
}

function apiKey(): string {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) {
    throw new Error(
      "TTS_UNAVAILABLE: GEMINI_API_KEY is not set — voiced renders need it (silent cuts still work).",
    );
  }
  return key;
}

function model(): string {
  return process.env.GEMINI_TTS_MODEL?.trim() || GEMINI_TTS_DEFAULT_MODEL;
}

/** Edge-style voice names ("en-US-AriaNeural") select the language only —
 *  they are not Gemini voices. Explicit config (`GEMINI_TTS_VOICE`) or a
 *  real Gemini voice name passes through; otherwise rotate randomly so
 *  every request sounds a little different. */
function voiceName(requested?: string): string {
  const custom = process.env.GEMINI_TTS_VOICE?.trim();
  if (custom && KNOWN_VOICES.has(custom)) return custom;
  if (requested && KNOWN_VOICES.has(requested.trim())) return requested.trim();
  return pickGeminiVoice();
}

function wavHeader(dataLength: number, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataLength, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // byte rate (16-bit mono)
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write("data", 36);
  header.writeUInt32LE(dataLength, 40);
  return header;
}

export interface SynthesizedSpeech {
  /** Complete WAV file bytes (16-bit PCM mono). */
  wav: Buffer;
  sampleRate: number;
  durationMs: number;
  /** The Gemini voice that actually spoke (for logs/meta). */
  voice: string;
}

/** Synthesize narration to speech. Throws `TTS_UNAVAILABLE: …` on failure. */
export async function synthesizeGeminiSpeech(
  text: string,
  opts: { voice?: string; model?: string } = {},
): Promise<SynthesizedSpeech> {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) throw new Error("TTS_UNAVAILABLE: empty narration — nothing to voice.");
  const chosenModel = opts.model?.trim() || model();
  const chosenVoice = voiceName(opts.voice);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  let res: Response;
  try {
    res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosenModel)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey(),
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: clean }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: chosenVoice } },
            },
          },
        }),
        signal: controller.signal,
      },
    );
  } catch (error) {
    throw new Error(
      `TTS_UNAVAILABLE: Gemini TTS request failed (${error instanceof Error ? error.message : String(error)}).`,
    );
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `TTS_UNAVAILABLE: Gemini TTS HTTP ${res.status} ${detail.slice(0, 200)}`,
    );
  }
  const body = (await res.json()) as {
    candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] } }[];
  };
  const parts = body.candidates?.[0]?.content?.parts ?? [];
  const audio = parts.find((p) => p.inlineData?.data);
  if (!audio?.inlineData?.data) {
    throw new Error("TTS_UNAVAILABLE: Gemini TTS returned no audio.");
  }
  const rateMatch = /rate=(\d+)/.exec(audio.inlineData.mimeType ?? "");
  const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
  const pcm = Buffer.from(audio.inlineData.data, "base64");
  const durationMs = Math.round((pcm.length / (sampleRate * 2)) * 1000);
  if (durationMs <= 0) throw new Error("TTS_UNAVAILABLE: Gemini TTS returned empty audio.");
  return { wav: Buffer.concat([wavHeader(pcm.length, sampleRate), pcm]), sampleRate, durationMs, voice: chosenVoice };
}

/**
 * Even word split across the measured audio length. Uniform, not
 * word-locked (Gemini gives no boundaries) — karaoke still advances with
 * the voice instead of sitting static.
 */
export function estimateWordTimings(
  narration: string,
  totalMs: number,
  leadInMs = 0,
): TtsWord[] {
  const words = narration.split(/\s+/).filter(Boolean);
  if (words.length === 0 || totalMs <= 0) return [];
  const per = totalMs / words.length;
  return words.map((text, i) => ({
    text,
    startMs: Math.round(leadInMs + i * per),
    endMs: Math.round(leadInMs + (i + 1) * per),
  }));
}
