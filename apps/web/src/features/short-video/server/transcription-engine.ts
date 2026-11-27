import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { SubtitleStyle } from "./video-postprocess";

// ─── Python transcription engine (repo scripts) ──────────────────────────────
// Thin server-side wrapper around apps/web/scripts/transcription-engine.py.
//   transcribe in.mp4 → { segments:[{index,startMs,endMs,text}], language, model }
//   burn in.mp4 --segments segs.json --style-key <preset> → styled burned mp4
// The preset is chosen from the source video type (see styleKeyForSource). Any
// explicit SubtitleStyle fields override the preset. Falls back gracefully to
// the TS/ffmpeg burnBottomCaptions in the caller when the engine is missing.

/** Map a source video to a caption style preset by its video type. */
export function styleKeyForSource(
  kind: string | null | undefined,
  durationMs: number | null | undefined,
): "kinetic" | "clean" | "elegant" {
  if (kind === "YOUTUBE" && (durationMs ?? 0) >= 300_000) return "elegant";
  if (kind === "YOUTUBE" && (durationMs ?? 0) >= 60_000) return "clean";
  return "kinetic";
}

function engineScriptPath(): string | null {
  const candidates = [
    resolve(process.cwd(), "scripts/transcription-engine.py"),
    resolve(process.cwd(), "web/scripts/transcription-engine.py"),
    resolve(process.cwd(), "apps/web/scripts/transcription-engine.py"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function pythonInvocation(): { binary: string; flag?: string } {
  if (process.platform === "win32") return { binary: "py", flag: "-3" };
  return { binary: "python3" };
}

function runPython(args: string[], timeoutMs: number): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  const script = engineScriptPath();
  if (!script) {
    return Promise.resolve({ ok: false, stdout: "", stderr: "transcription-engine.py not found" });
  }
  const { binary, flag } = pythonInvocation();
  const execArgs = flag ? [flag, script, ...args] : [script, ...args];
  return new Promise((resolvePromise) => {
    execFile(binary, execArgs, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolvePromise(
        error
          ? { ok: false, stdout, stderr: (stderr || error.message).slice(0, 1000) }
          : { ok: true, stdout, stderr },
      );
    });
  });
}

/** True when the Python engine script is reachable (python + script). */
export async function hasPythonTranscriptionEngine(): Promise<boolean> {
  return (await runPython(["transcribe", "--help"], 30_000)).ok;
}

/** Burn caption text onto a video file with the Python engine + style preset.
 *  Returns the burned video buffer. Explicit `style` fields override the preset. */
export async function burnCaptionsWithPythonEngine(
  inputPath: string,
  text: string,
  style: SubtitleStyle,
  styleKey: string,
): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "burn-python-"));
  try {
    const segmentsFile = join(dir, "segs.json");
    const outFile = join(dir, "out.mp4");
    await writeFile(
      segmentsFile,
      JSON.stringify({ segments: [{ index: 0, startMs: 0, endMs: 1, text }] }),
      "utf-8",
    );

    const args = ["burn", inputPath, "--segments", segmentsFile, "--out", outFile, "--style-key", styleKey];
    if (style.font) args.push("--font", style.font);
    if (style.fill) args.push("--fill", style.fill);
    if (style.highlight) args.push("--highlight", style.highlight);
    if (style.animation) args.push("--animation", style.animation);
    if (style.position) args.push("--position", style.position);

    const result = await runPython(args, 600_000);
    if (!result.ok) {
      throw new Error(`[transcription-engine] ${result.stderr || result.stdout}`.slice(0, 600));
    }
    const buffer = await readFile(outFile);
    if (buffer.length === 0) {
      throw new Error("[transcription-engine] burn produced an empty file");
    }
    return buffer;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}