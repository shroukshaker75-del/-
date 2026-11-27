import {
  makeClipPackOutputSchema,
  RepurposeSummarySchema,
  type ClipPack,
  type ClipPackItem,
  type RepurposeSummary,
} from "./types";
import {
  REPURPOSE_SYSTEM_PROMPT,
  buildChannelPackBrief,
  buildClipPackPrompt,
  buildSummaryPrompt,
  type ChannelPackBriefLayers,
  type ClipPackPromptLayers,
  type SummaryPromptLayers,
} from "./prompt";
import type {
  ContentFactoryPromptLayers,
} from "../content/prompt";
import type {
  ContentFactorySchemaContext,
} from "../content/types";
import type { Transcript } from "../video/reels-types";

// ─── Feature 18: repurpose engine (provider-agnostic, mirror video/reels-engine) ─
// Three LLM steps (summary, clip pack, channel pack) each with ONE repair pass.
// The channel pack reuses the installed content-factory engine with the derived
// source topic as the pillar set — no approved strategy is required.

export type RepurposeGenerateStructuredOutput = <T>(
  prompt: string,
  schema: unknown,
) => Promise<T>;

export class RepurposeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RepurposeError";
  }
}

// ─── Summary ─────────────────────────────────────────────────────────────────

export interface SummarizeVideoParams {
  layers: SummaryPromptLayers;
  generateStructuredOutput: RepurposeGenerateStructuredOutput;
}

export function summarizeVideo(params: SummarizeVideoParams): Promise<RepurposeSummary> {
  const prompt = [REPURPOSE_SYSTEM_PROMPT, "", buildSummaryPrompt(params.layers)].join("\n");
  return withRepair(prompt, RepurposeSummarySchema, params.generateStructuredOutput, (issues) =>
    new RepurposeError(`Summarization failed validation (after repair): ${issues}`),
  ).then((summary) => summary);
}

// ─── Clip pack ───────────────────────────────────────────────────────────────

export interface PlanClipPackParams {
  layers: ClipPackPromptLayers;
  generateStructuredOutput: RepurposeGenerateStructuredOutput;
}

export function planClipPack(params: PlanClipPackParams): Promise<ClipPack> {
  const { durationMs } = params.layers;
  const prompt = [REPURPOSE_SYSTEM_PROMPT, "", buildClipPackPrompt(params.layers)].join("\n");
  const outputSchema = makeClipPackOutputSchema(durationMs);

  return withRepair(prompt, outputSchema, params.generateStructuredOutput, (issues) =>
    new RepurposeError(`Clip pack failed validation (after repair): ${issues}`),
  );
}

// ─── Channel pack (feeds runContentFactory) ──────────────────────────────────

/** The derived topic the channel-pack assets must cite as their pillar. */
export function deriveSourceTopic(summary: RepurposeSummary): string {
  const clean = summary.topic.trim();
  return clean.length > 80 ? clean.slice(0, 80) : clean;
}

export interface BuildChannelPackParams {
  summary: RepurposeSummary;
  clips: ClipPackItem[];
  assetTypes: string[];
  tone: string;
}

export interface ChannelPackInputs {
  /** The prompt layers the factory engine serializes (strategy-less). */
  layers: ContentFactoryPromptLayers;
  /** The schema context used to validate the factory output. */
  schemaContext: ContentFactorySchemaContext;
  /** The one-document brief the assets are grounded on. */
  brief: string;
  /** The exact pillar label the assets must cite. */
  sourceTopic: string;
}

/** Builds factory-engine inputs from the summary + clip pack (no strategy gate). */
export function buildChannelPackInputs(params: BuildChannelPackParams): ChannelPackInputs {
  const sourceTopic = deriveSourceTopic(params.summary);
  const briefLayers: ChannelPackBriefLayers = {
    summary: params.summary,
    clips: params.clips,
  };
  const brief = buildChannelPackBrief(briefLayers);

  const layers: ContentFactoryPromptLayers = {
    brief,
    types: params.assetTypes,
    tone: params.tone,
    pillars: [sourceTopic],
    warnings: [],
  };

  const schemaContext: ContentFactorySchemaContext = {
    pillars: [sourceTopic],
    requestedTypes: params.assetTypes,
  };

  return { layers, schemaContext, brief, sourceTopic };
}

// ─── Shared structured-call helper ───────────────────────────────────────────

async function withRepair<T>(
  prompt: string,
  outputSchema: { safeParse(raw: unknown): { success: true; data: T } | { success: false; error: { issues: { path: (string | number)[]; message: string }[] } } },
  generateStructuredOutput: RepurposeGenerateStructuredOutput,
  makeError: (issues: string) => RepurposeError,
): Promise<T> {
  let parsed: ReturnType<typeof outputSchema.safeParse> | null = null;
  let firstFailure: string | null = null;

  try {
    const raw = await generateStructuredOutput(prompt, outputSchema);
    parsed = outputSchema.safeParse(raw);
    if (parsed.success) return parsed.data;
    firstFailure = formatIssues(parsed.error.issues);
  } catch (error) {
    firstFailure = error instanceof Error ? error.message : String(error);
  }

  const repairPrompt =
    `${prompt}\n\n=== YOUR PREVIOUS ATTEMPT FAILED — FIX IT ===\n` +
    `The previous attempt produced this failure:\n${firstFailure}\n\n` +
    `Return the FULL corrected output as STRICT JSON — same keys, same rules, ` +
    `every constraint above satisfied exactly. Do not apologize or explain.`;

  let repairedRaw: unknown;
  try {
    repairedRaw = await generateStructuredOutput(repairPrompt, outputSchema);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new RepurposeError(`Repurpose generation failed: ${message}`);
  }

  const repaired = outputSchema.safeParse(repairedRaw);
  if (!repaired.success) {
    throw makeError(formatIssues(repaired.error.issues));
  }

  return repaired.data;
}

/** Helper for building the summary layer from a persisted summary Json. */
export function summaryFromStored(raw: unknown): RepurposeSummary | null {
  const parsed = RepurposeSummarySchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Compact one-line-per-issue Zod error list for the repair prompt. */
function formatIssues(issues: { path: (string | number)[]; message: string }[]): string {
  return issues
    .slice(0, 10)
    .map((issue) => `- ${issue.path.length > 0 ? issue.path.join(".") : "output"}: ${issue.message}`)
    .join("\n");
}