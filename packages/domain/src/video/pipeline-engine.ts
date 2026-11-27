import {
  makeVideoHookPlanOutputSchema,
  ScenePlanSchema,
  type ScenePlan,
  type VideoHookPlanOutput,
} from "./pipeline-types";
import {
  buildHookPlanPrompt,
  buildScenePlanPrompt,
  VIDEO_PIPELINE_SYSTEM_PROMPT,
  type VideoHookPlanLayers,
  type VideoScenePlanLayers,
} from "./pipeline-prompt";

// ─── Feature 16: pipeline engines (provider-agnostic, mirror content/engine) ──
// The caller injects a generateStructuredOutput function (usually an
// LLMGateway). Each engine makes ONE structured call with a single repair
// pass: on Zod failure the exact issues are fed back for a corrected retry;
// a second failure throws (PIPELINE_FAILED at the route/worker) — no partial
// persist.

/** Matches LLMGateway.generateStructuredOutput so a gateway passes directly. */
export type VideoGenerateStructuredOutput = <T>(prompt: string, schema: unknown) => Promise<T>;

export class PipelineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PipelineError";
  }
}

export interface RunHookPlanParams {
  layers: VideoHookPlanLayers;
  /** Exact pillar names from the APPROVED strategy (membership rule). */
  pillars: string[];
  /** Prerequisite warnings carried through from the API layer. */
  warnings?: string[];
  generateStructuredOutput: VideoGenerateStructuredOutput;
}

export interface HookPlanResult {
  variants: VideoHookPlanOutput["variants"];
  /** Prerequisite warnings carried through from the API layer. */
  warnings: string[];
}

/** Generate the 4 hook variants (with full scripts) in one structured call. */
export async function runVideoHookPlan(
  params: RunHookPlanParams,
): Promise<HookPlanResult> {
  const prompt = [
    VIDEO_PIPELINE_SYSTEM_PROMPT,
    "",
    buildHookPlanPrompt(params.layers),
  ].join("\n");
  const outputSchema = makeVideoHookPlanOutputSchema(params.pillars);

  let parsed: ReturnType<typeof outputSchema.safeParse> | null = null;
  let firstFailure: string | null = null;

  try {
    const raw = await params.generateStructuredOutput(prompt, outputSchema);
    parsed = outputSchema.safeParse(raw);
    if (parsed.success) {
      return { variants: parsed.data.variants, warnings: params.warnings ?? [] };
    }
    firstFailure = formatIssues(parsed.error.issues);
  } catch (error) {
    firstFailure = error instanceof Error ? error.message : String(error);
  }

  const repairPrompt =
    `${prompt}\n\n=== YOUR PREVIOUS ATTEMPT FAILED — FIX IT ===\n` +
    `The previous attempt produced this failure:\n${firstFailure}\n\n` +
    `Return the FULL corrected hook plan as STRICT JSON — same keys, same rules, ` +
    `every constraint above satisfied exactly. Do not apologize or explain.`;

  let repairedRaw: unknown;
  try {
    repairedRaw = await params.generateStructuredOutput(repairPrompt, outputSchema);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new PipelineError(`Hook plan generation failed: ${message}`);
  }

  const repaired = outputSchema.safeParse(repairedRaw);
  if (!repaired.success) {
    throw new PipelineError(
      `Hook plan failed validation (after repair): ${formatIssues(repaired.error.issues)}`,
    );
  }

  return { variants: repaired.data.variants, warnings: params.warnings ?? [] };
}

export interface RunScenePlanParams {
  layers: VideoScenePlanLayers;
  generateStructuredOutput: VideoGenerateStructuredOutput;
}

export interface ScenePlanResult {
  scenes: ScenePlan["scenes"];
}

/** Break one variant's script into shot-per-scene beats. */
export async function runScenePlan(params: RunScenePlanParams): Promise<ScenePlanResult> {
  const prompt = [
    VIDEO_PIPELINE_SYSTEM_PROMPT,
    "",
    buildScenePlanPrompt(params.layers),
  ].join("\n");

  let parsed: ReturnType<typeof ScenePlanSchema.safeParse> | null = null;
  let firstFailure: string | null = null;

  try {
    const raw = await params.generateStructuredOutput(prompt, ScenePlanSchema);
    parsed = ScenePlanSchema.safeParse(raw);
    if (parsed.success) {
      return { scenes: parsed.data.scenes };
    }
    firstFailure = formatIssues(parsed.error.issues);
  } catch (error) {
    firstFailure = error instanceof Error ? error.message : String(error);
  }

  const repairPrompt =
    `${prompt}\n\n=== YOUR PREVIOUS ATTEMPT FAILED — FIX IT ===\n` +
    `The previous attempt produced this failure:\n${firstFailure}\n\n` +
    `Return the FULL corrected scene plan as STRICT JSON — same keys, same rules, ` +
    `every constraint above satisfied exactly. Do not apologize or explain.`;

  let repairedRaw: unknown;
  try {
    repairedRaw = await params.generateStructuredOutput(repairPrompt, ScenePlanSchema);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new PipelineError(`Scene plan generation failed: ${message}`);
  }

  const repaired = ScenePlanSchema.safeParse(repairedRaw);
  if (!repaired.success) {
    throw new PipelineError(
      `Scene plan failed validation (after repair): ${formatIssues(repaired.error.issues)}`,
    );
  }

  return { scenes: repaired.data.scenes };
}

/** Compact one-line-per-issue Zod error list for the repair prompt. */
function formatIssues(issues: { path: (string | number)[]; message: string }[]): string {
  return issues
    .slice(0, 10)
    .map((issue) => `- ${issue.path.length > 0 ? issue.path.join(".") : "output"}: ${issue.message}`)
    .join("\n");
}
