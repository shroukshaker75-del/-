import {
  BrandBookOutputSchema,
  BrandNamesOutputSchema,
  type BrandBookOutput,
  type BrandNameIdea,
  type BrandNameTarget,
} from "./types";
import {
  BRAND_DESIGNER_SYSTEM_PROMPT,
  NAMING_STRATEGIST_SYSTEM_PROMPT,
  buildBrandBookPrompt,
  buildBrandNamesPrompt,
} from "./prompt";

// ─── Branding engines ─────────────────────────────────────────────────────────
// Provider-agnostic (Zod only, like the positioning/persona engines): the
// caller injects a generateStructuredOutput function, usually backed by an
// LLMGateway.

/** Matches the signature of LLMGateway.generateStructuredOutput so the gateway
 *  can be passed directly (no adapter needed). */
export type BrandingGenerateStructuredOutput = <T>(
  prompt: string,
  schema: unknown,
) => Promise<T>;

export class BrandingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrandingError";
  }
}

// ─── Brand name generation ───────────────────────────────────────────────────

export interface RunBrandNamesParams {
  /** What the name is for: the business or a specific product/service. */
  target: BrandNameTarget;
  /** How many ideas to generate (3-6). */
  count: number;
  /** Free-text description of the thing being named (product/service mode). */
  description?: string;
  /** Business context: raw Prisma BusinessBrain row or nothing. */
  brain?: unknown;
  /** Approved positioning row (names must support it), or nothing. */
  positioning?: unknown;
  generateStructuredOutput: BrandingGenerateStructuredOutput;
}

/** Generate brand name ideas. Validates + enforces the requested count. */
export async function runBrandNames(
  params: RunBrandNamesParams,
): Promise<BrandNameIdea[]> {
  const prompt = [
    NAMING_STRATEGIST_SYSTEM_PROMPT,
    "",
    buildBrandNamesPrompt(
      params.target,
      params.count,
      params.description,
      params.brain,
      params.positioning,
    ),
  ].join("\n");

  let raw: unknown;
  try {
    raw = await params.generateStructuredOutput(prompt, BrandNamesOutputSchema);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new BrandingError(`Brand name generation failed: ${message}`);
  }

  const parsed = BrandNamesOutputSchema.safeParse(raw);
  if (!parsed.success) {
    throw new BrandingError(`Brand name output failed validation: ${parsed.error.message}`);
  }

  if (parsed.data.names.length < params.count) {
    throw new BrandingError(
      `Brand name generation returned ${parsed.data.names.length} ideas, expected ${params.count}`,
    );
  }

  return parsed.data.names.slice(0, params.count);
}

// ─── Brand book generation ───────────────────────────────────────────────────

export interface RunBrandBookParams {
  /** Business context: raw Prisma BusinessBrain row (with brands relation). */
  brain?: unknown;
  /** Approved positioning row (identity must express it), or nothing. */
  positioning?: unknown;
  generateStructuredOutput: BrandingGenerateStructuredOutput;
}

/** Generate the complete brand book. Validates + shapes the LLM output. */
export async function runBrandBook(
  params: RunBrandBookParams,
): Promise<BrandBookOutput> {
  const prompt = [
    BRAND_DESIGNER_SYSTEM_PROMPT,
    "",
    buildBrandBookPrompt(params.brain, params.positioning),
  ].join("\n");

  let raw: unknown;
  try {
    raw = await params.generateStructuredOutput(prompt, BrandBookOutputSchema);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new BrandingError(`Brand book generation failed: ${message}`);
  }

  const parsed = BrandBookOutputSchema.safeParse(raw);
  if (!parsed.success) {
    throw new BrandingError(`Brand book output failed validation: ${parsed.error.message}`);
  }

  return parsed.data;
}
