import {
  makeKeyMomentsPlanOutputSchema,
  TranscriptSchema,
  type KeyMomentsPlan,
  type Transcript,
} from "./reels-types";
import {
  buildKeyMomentsPrompt,
  REELS_SYSTEM_PROMPT,
  type KeyMomentsPromptLayers,
} from "./reels-prompt";

// ─── Feature 17: key-moment engine (provider-agnostic, mirror content/engine) ─
// One structured call over the transcript + one repair pass. The duration is
// baked into the schema (factory) so out-of-range or sub-second clips fail
// validation and feed back to the model.

/** Matches LLMGateway.generateStructuredOutput so a gateway passes directly. */
export type ReelsGenerateStructuredOutput = <T>(prompt: string, schema: unknown) => Promise<T>;

export class ReelsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReelsError";
  }
}

export interface PickKeyMomentsParams {
  layers: KeyMomentsPromptLayers;
  generateStructuredOutput: ReelsGenerateStructuredOutput;
}

export interface KeyMomentsResult {
  segments: KeyMomentsPlan["segments"];
}

/** Pick the 3-4 best moments of the transcript to repurpose as reels. */
export async function pickKeyMoments(params: PickKeyMomentsParams): Promise<KeyMomentsResult> {
  const { durationMs } = params.layers;
  const prompt = [REELS_SYSTEM_PROMPT, "", buildKeyMomentsPrompt(params.layers)].join("\n");
  const outputSchema = makeKeyMomentsPlanOutputSchema(durationMs);

  let parsed: ReturnType<typeof outputSchema.safeParse> | null = null;
  let firstFailure: string | null = null;

  try {
    const raw = await params.generateStructuredOutput(prompt, outputSchema);
    parsed = outputSchema.safeParse(raw);
    if (parsed.success) {
      return { segments: parsed.data.segments };
    }
    firstFailure = formatIssues(parsed.error.issues);
  } catch (error) {
    firstFailure = error instanceof Error ? error.message : String(error);
  }

  const repairPrompt =
    `${prompt}\n\n=== YOUR PREVIOUS ATTEMPT FAILED — FIX IT ===\n` +
    `The previous attempt produced this failure:\n${firstFailure}\n\n` +
    `Return the FULL corrected key-moment plan as STRICT JSON — same keys, same rules, ` +
    `timestamps inside the video duration. Do not apologize or explain.`;

  let repairedRaw: unknown;
  try {
    repairedRaw = await params.generateStructuredOutput(repairPrompt, outputSchema);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ReelsError(`Key-moment picking failed: ${message}`);
  }

  const repaired = outputSchema.safeParse(repairedRaw);
  if (!repaired.success) {
    throw new ReelsError(
      `Key-moment plan failed validation (after repair): ${formatIssues(repaired.error.issues)}`,
    );
  }

  return { segments: repaired.data.segments };
}

/** Helper for building the transcript layer from persisted segments. */
export function transcriptFromSegments(segments: unknown): Transcript | null {
  if (!Array.isArray(segments)) return null;
  const parsed = TranscriptSchema.safeParse(segments);
  return parsed.success ? parsed.data : null;
}

/** Compact one-line-per-issue Zod error list for the repair prompt. */
function formatIssues(issues: { path: (string | number)[]; message: string }[]): string {
  return issues
    .slice(0, 10)
    .map((issue) => `- ${issue.path.length > 0 ? issue.path.join(".") : "output"}: ${issue.message}`)
    .join("\n");
}