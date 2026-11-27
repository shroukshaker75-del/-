import { MarketingStrategyOutputSchema, type MarketingStrategyOutput } from "./types";
import { STRATEGY_STRATEGIST_SYSTEM_PROMPT, buildStrategyPrompt, type StrategyEvidenceLayers } from "./prompt";

// ─── Strategy engine ─────────────────────────────────────────────────────────
// Provider-agnostic (Zod only, like the positioning/branding engines): the
// caller injects a generateStructuredOutput function, usually backed by an
// LLMGateway. Single structured call — the strategy is a synthesis task with
// a fixed output shape.

/** Matches the signature of LLMGateway.generateStructuredOutput so the gateway
 *  can be passed directly (no adapter needed). */
export type StrategyGenerateStructuredOutput = <T>(
  prompt: string,
  schema: unknown,
) => Promise<T>;

export class StrategyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StrategyError";
  }
}

export interface RunStrategyParams {
  /** Every evidence layer the strategy synthesizes from. */
  layers: StrategyEvidenceLayers;
  generateStructuredOutput: StrategyGenerateStructuredOutput;
}

export interface StrategyResult {
  /** Validated, structured strategy (nine sections). */
  strategy: MarketingStrategyOutput;
  /** Prerequisite warnings carried through to the stored row. */
  warnings: string[];
}

/** Generate the complete marketing strategy. Validates + shapes the LLM output. */
export async function runStrategy(
  params: RunStrategyParams,
): Promise<StrategyResult> {
  const prompt = [
    STRATEGY_STRATEGIST_SYSTEM_PROMPT,
    "",
    buildStrategyPrompt(params.layers),
  ].join("\n");

  let raw: unknown;
  try {
    raw = await params.generateStructuredOutput(prompt, MarketingStrategyOutputSchema);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new StrategyError(`Strategy generation failed: ${message}`);
  }

  const parsed = MarketingStrategyOutputSchema.safeParse(raw);
  if (!parsed.success) {
    throw new StrategyError(`Strategy output failed validation: ${parsed.error.message}`);
  }

  return {
    strategy: parsed.data,
    warnings: params.layers.warnings ?? [],
  };
}
