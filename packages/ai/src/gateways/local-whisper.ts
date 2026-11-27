import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { TranscriptionResult, WhisperSegment } from "./openai-whisper";

// ─── Feature 17 (P1.3): local Python transcription engine ────────────────────
// Wraps apps/web/scripts/transcription-engine.py (openai-whisper, fully local —
// no API key needed). Produces the same TranscriptionResult shape as the OpenAI
// Whisper gateway, so callers swap freely:
//   transcribe "in.mp4" → { segments:[{index,startMs,endMs,text}], language, model }
// The engine also burns styled captions (python `burn` subcommand) but that path
// is consumed through the restyle route via the repo scripts, not here.

interface SegmentFile {
  segments: WhisperSegment[];
  language?: string;
  model: string;
}

/** Engine script location relative to the repo root (worker runs inside apps/*). */
function engineScriptPath(): string | null {
  const candidates = [
    resolve(process.cwd(), "../web/scripts/transcription-engine.py"),
    resolve(process.cwd(), "apps/web/scripts/transcription-engine.py"),
    resolve(process.cwd(), "web/scripts/transcription-engine.py"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function pythonInvocation(): { binary: string; flag?: string } {
  // `py -3` picks the newest Python 3 on Windows; fall back to `python3`/`python`.
  if (process.platform === "win32") return { binary: "py", flag: "-3" };
  return { binary: "python3" };
}

function runPython(args: string[], timeoutMs: number): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  const script = engineScriptPath();
  if (!script) {
    return Promise.resolve({ ok: false, stdout: "", stderr: "transcription-engine.py not found in the repo" });
  }
  const { binary, flag } = pythonInvocation();
  const execArgs = flag ? [flag, script, ...args] : [script, ...args];
  return new Promise((resolvePromise) => {
    execFile(binary, execArgs, { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolvePromise(
        error
          ? { ok: false, stdout, stderr: (stderr || error.message).slice(0, 1000) }
          : { ok: true, stdout, stderr },
      );
    });
  });
}

/** True when the Python engine is reachable (python + script present + whisper importable). */
export async function hasLocalTranscription(): Promise<boolean> {
  const probe = await runPython(["transcribe", "--help"], 30_000);
  return probe.ok;
}

export class LocalWhisperGateway {
  /** Whisper model label (repo default: "base" — fast + accurate for short-form). */
  constructor(private readonly model: string = "base") {}

  /** Transcribes the audio track of an on-disk video file via the Python engine. */
  async transcribeVideo(filePath: string): Promise<TranscriptionResult> {
    const dir = await mkdtemp(join(tmpdir(), "transcribe-json-"));
    const outJson = join(dir, "segments.json");
    try {
      const result = await runPython(["transcribe", filePath, "--model", this.model, "--out-json", outJson], 600_000);
      if (!result.ok) {
        throw new Error(`[transcription-engine] ${result.stderr || result.stdout}`.slice(0, 600));
      }
      const raw = await readFile(outJson, "utf-8");
      const payload = JSON.parse(raw) as SegmentFile;
      if (!Array.isArray(payload.segments) || payload.segments.length === 0) {
        throw new Error("[transcription-engine] engine returned no segments");
      }
      return {
        segments: payload.segments,
        ...(typeof payload.language === "string" ? { language: payload.language } : {}),
        model: payload.model ?? this.model,
      };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}