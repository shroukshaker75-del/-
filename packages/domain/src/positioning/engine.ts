import {
  PositioningOutputSchema,
  POSITIONING_SECTION_SCHEMAS,
  type PositioningOutput,
  type PositioningSection,
} from "./types";
import {
  POSITIONING_STRATEGIST_SYSTEM_PROMPT,
  buildPositioningPrompt,
  buildPositioningSectionPrompt,
} from "./prompt";

// ─── Positioning engine ───────────────────────────────────────────────────────
// Provider-agnostic (Zod only, like the research/persona engines): the caller
// injects a generateStructuredOutput function, usually backed by an LLMGateway.

/** Matches the signature of LLMGateway.generateStructuredOutput so the gateway
 *  can be passed directly (no adapter needed). */
export type PositioningGenerateStructuredOutput = <T>(
  prompt: string,
  schema: unknown,
) => Promise<T>;

export class PositioningError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PositioningError";
  }
}

export interface RunPositioningParams {
  /** Optional business context: raw Prisma BusinessBrain row (with products,
   *  brands, audiences relations) or nothing. */
  brain?: unknown;
  /** Competitor records (raw Prisma Competitor rows). */
  competitors?: unknown;
  /** Latest COMPETITOR research report content (validated ReportContent). */
  report?: unknown;
  /** Latest marketing audit (raw Prisma MarketingAudit row). */
  audit?: unknown;
  generateStructuredOutput: PositioningGenerateStructuredOutput;
}

/** Generate the seven positioning outputs. Validates + shapes the LLM output. */
export async function runPositioning(
  params: RunPositioningParams,
): Promise<PositioningOutput> {
  const prompt = [
    POSITIONING_STRATEGIST_SYSTEM_PROMPT,
    "",
    buildPositioningPrompt(params.brain, params.competitors, params.report, params.audit),
  ].join("\n");

  let raw: unknown;
  try {
    raw = await params.generateStructuredOutput(prompt, PositioningOutputSchema);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new PositioningError(`Positioning generation failed: ${message}`);
  }

  const parsed = PositioningOutputSchema.safeParse(raw);
  if (!parsed.success) {
    throw new PositioningError(`Positioning output failed validation: ${parsed.error.message}`);
  }

  return parsed.data;
}

export interface RunPositioningSectionParams {
  /** Which section to regenerate (one of POSITIONING_SECTIONS). */
  section: PositioningSection;
  /** The rejected content the user disliked. */
  rejected: string;
  /** Same evidence layers as the full run. */
  brain?: unknown;
  competitors?: unknown;
  report?: unknown;
  audit?: unknown;
  /** Current positioning (all sections) so the new one takes a fresh angle. */
  previous?: unknown;
  generateStructuredOutput: PositioningGenerateStructuredOutput;
}

/**
 * Regenerate ONE positioning section atomically (~1/7 the tokens of a full
 * run) — the user regenerates only what they dislike.
 */
export async function runPositioningSection(
  params: RunPositioningSectionParams,
): Promise<Partial<PositioningOutput>> {
  const prompt = [
    POSITIONING_STRATEGIST_SYSTEM_PROMPT,
    "",
    buildPositioningSectionPrompt(
      params.section,
      params.rejected,
      params.brain,
      params.competitors,
      params.report,
      params.audit,
      params.previous,
    ),
  ].join("\n");

  const schema = POSITIONING_SECTION_SCHEMAS[params.section];

  let raw: unknown;
  try {
    raw = await params.generateStructuredOutput(prompt, schema);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new PositioningError(`Positioning section regeneration failed: ${message}`);
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new PositioningError(
      `Positioning section output failed validation: ${parsed.error.message}`,
    );
  }

  return parsed.data as Partial<PositioningOutput>;
}
