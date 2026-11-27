import { z } from "zod";

// ─── Auto B-roll (Edit Studio Q8) ────────────────────────────────────────────
// The owner just talks; the AI watches the words and plants matching stock
// scenes over the video so viewers don't get bored. Provider-agnostic like
// pickKeyMoments: the route passes its gateway's generateStructuredOutput,
// this file owns prompt + validation + timeline hygiene.

export const AutoSceneSchema = z.object({
  /** Seconds into the (post-range) timeline, near the matching speech. */
  atSeconds: z.number().min(0).max(86400),
  /** 2–5 concrete visual words for the stock search, e.g. "crowd cheering". */
  query: z.string().trim().min(2).max(40),
});

export type AutoScene = z.infer<typeof AutoSceneSchema>;

export const AutoSceneListSchema = z.array(AutoSceneSchema).max(10);

export interface AutoSceneSegment {
  startMs: number;
  endMs: number;
  text: string;
}

function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function buildAutoBrollPrompt(
  segments: AutoSceneSegment[],
  durationSeconds: number,
  count: number,
): string {
  const lines = segments.map(
    (s) => `[${clock(s.startMs)}–${clock(s.endMs)}] ${s.text.slice(0, 160)}`,
  );
  return [
    "You direct viewer retention for a talking-head video. The speaker never changes shot, so viewers get bored — your job is to pick moments that deserve a stock scene laid OVER the speaker (they keep talking underneath).",
    "",
    "TRANSCRIPT (timestamps are seconds into the final video):",
    ...lines,
    "",
    `VIDEO LENGTH: ${Math.round(durationSeconds)}s. Pick up to ${count} scenes.`,
    "RULES:",
    "- atSeconds must sit inside speech (1s after a line starts), never inside a pause, never in the first 3 seconds.",
    "- Keep scenes at least 6 seconds apart — spread them across the whole video, not clustered.",
    "- query is 2-5 CONCRETE visual words a stock library will have (objects, places, actions). Never abstract words (never 'success', 'strategy', 'mindset'). Never 'talking head' or 'person speaking' — we already have that.",
    "- Match what is actually being discussed at that timestamp.",
    "- Prefer variety: no two queries alike.",
    '- Return JSON array only: [{"atSeconds": 12, "query": "crowd cheering"}].',
  ].join("\n");
}

export type AutoSceneGenerator = <T>(prompt: string, schema: unknown) => Promise<T>;

/**
 * Ask the model for scenes, then enforce timeline hygiene the model can't
 * be trusted with: clamp into range, sort, enforce 6s spacing, cap count.
 * Never throws — returns [] when the model fails, so the edit still runs.
 */
export async function pickAutoScenes(
  generate: AutoSceneGenerator,
  segments: AutoSceneSegment[],
  durationSeconds: number,
  count: number,
): Promise<AutoScene[]> {
  try {
    const raw = await generate<unknown>(
      buildAutoBrollPrompt(segments, durationSeconds, count),
      AutoSceneListSchema,
    );
    const parsed = AutoSceneListSchema.safeParse(raw);
    if (!parsed.success) return [];
    const sorted = parsed.data
      .map((s) => ({
        atSeconds: Math.min(Math.max(3, s.atSeconds), Math.max(4, durationSeconds - 2)),
        query: s.query.trim(),
      }))
      .filter((s) => s.query.length >= 2)
      .sort((a, b) => a.atSeconds - b.atSeconds);
    const spaced: AutoScene[] = [];
    for (const s of sorted) {
      if (spaced.length >= count) break;
      const last = spaced[spaced.length - 1];
      if (last && s.atSeconds - last.atSeconds < 6) continue;
      spaced.push(s);
    }
    return spaced;
  } catch {
    return [];
  }
}
