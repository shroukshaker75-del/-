import OpenAI from "openai";
import { createReadStream } from "node:fs";

// ─── Feature 17: OpenAI Whisper transcription gateway ────────────────────────
// Turns an existing video's audio track into timestamped segments. Uses the
// `openai` SDK (already a package dependency) with `response_format:
// "verbose_json"` so every segment carries start/end seconds — the input for
// the key-moment picker. The worker streams the file from disk; nothing is
// ever upload in memory here.

export interface WhisperSegment {
  /** 0-based segment order. */
  index: number;
  /** Segment start in ms. */
  startMs: number;
  /** Segment end in ms. */
  endMs: number;
  /** Transcribed words. */
  text: string;
}

export interface TranscriptionResult {
  segments: WhisperSegment[];
  /** Detected language code when the provider reports one. */
  language?: string;
  /** The model that produced the transcription. */
  model: string;
}

export interface WhisperGatewayOptions {
  apiKey?: string;
  model?: string;
}

export function hasWhisperConfigured(): boolean {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

export class WhisperGateway {
  private readonly client: OpenAI;
  private readonly model: string;

  constructor(options: WhisperGatewayOptions = {}) {
    const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY;
    if (!apiKey?.trim()) {
      throw new Error(
        "OPENAI_API_KEY is not set — the Whisper transcription gateway needs it.",
      );
    }
    this.client = new OpenAI({ apiKey });
    this.model = options.model ?? process.env.WHISPER_MODEL ?? "whisper-1";
  }

  /** Transcribes the audio track of an on-disk video file (verbose_json). */
  async transcribeVideo(filePath: string): Promise<TranscriptionResult> {
    const response = await this.client.audio.transcriptions.create({
      model: this.model,
      file: createReadStream(filePath),
      response_format: "verbose_json",
    });

    const rawSegments = response.segments ?? [];
    // `segments` is typed as an array of segments; drop empty text + coerce
    // seconds to ms. Missing segment fields are skipped defensively so a
    // provider shape drift cannot corrupt the persisted transcript.
    const segments: WhisperSegment[] = [];
    for (const [index, segment] of rawSegments.entries()) {
      if (!segment) continue;
      const text = (segment.text ?? "").trim();
      if (!text) continue;
      const startMs = Math.round((segment.start ?? 0) * 1000);
      const endMs = Math.round((segment.end ?? 0) * 1000);
      segments.push({ index, startMs, endMs, text: text.slice(0, 2000) });
    }

    if (segments.length === 0) {
      throw new Error("Whisper returned no transcript segments for this video");
    }

    return {
      segments,
      ...(typeof response.language === "string" ? { language: response.language } : {}),
      model: this.model,
    };
  }
}