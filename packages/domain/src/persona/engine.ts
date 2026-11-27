import {
  GeneratedPersonasSchema,
  type GeneratedPersonas,
  type Persona,
} from "./types";
import { PERSONA_STRATEGIST_SYSTEM_PROMPT, buildPersonaPrompt } from "./prompt";

// ─── Persona engine ──────────────────────────────────────────────────────────
// Provider-agnostic (Zod only, like the research/audit engines): the caller
// injects a generateStructuredOutput function, usually backed by an LLMGateway.

/** Matches the signature of LLMGateway.generateStructuredOutput so the gateway
 *  can be passed directly (no adapter needed). */
export type PersonaGenerateStructuredOutput = <T>(
  prompt: string,
  schema: unknown,
) => Promise<T>;

/** Why a persona run failed — mapped to an API error code by the caller. */
export type PersonaErrorCode = "PROVIDER" | "OUTPUT_INVALID" | "COUNT_MISMATCH";

export class PersonaError extends Error {
  constructor(
    message: string,
    readonly code: PersonaErrorCode = "PROVIDER",
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "PersonaError";
  }
}

export interface RunPersonaGenerationParams {
  /** How many personas to generate (1–6). */
  count: number;
  /** Optional business context: a BrainSnapshot, raw Prisma BusinessBrain row, or nothing. */
  brain?: unknown;
  /** Optional customer-research report content (validated ReportContent) for evidence. */
  report?: unknown;
  generateStructuredOutput: PersonaGenerateStructuredOutput;
}

/** Generate a set of customer personas. Validates + shapes the LLM output. */
export async function runPersonaGeneration(
  params: RunPersonaGenerationParams,
): Promise<Persona[]> {
  const prompt = [
    PERSONA_STRATEGIST_SYSTEM_PROMPT,
    "",
    buildPersonaPrompt(params.count, params.brain, params.report),
  ].join("\n");

  let raw: unknown;
  try {
    raw = await params.generateStructuredOutput(prompt, GeneratedPersonasSchema);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // `cause` is kept so the caller can still tell WHY the provider call
    // failed. Flattening it into a string is what would make a usage-limit
    // refusal indistinguishable from a transient 429 and get answered with a
    // 503 "the AI is busy, retry" — inviting the retry storm the refusal
    // exists to stop. `packages/domain` deliberately does not depend on the
    // app's guardrail, so it forwards the cause rather than re-typing it.
    throw new PersonaError(`Persona generation failed: ${message}`, "PROVIDER", {
      cause: error,
    });
  }

  const parsed = GeneratedPersonasSchema.safeParse(raw);
  if (!parsed.success) {
    throw new PersonaError(
      `Persona output failed validation: ${parsed.error.message}`,
      "OUTPUT_INVALID",
    );
  }

  const result: GeneratedPersonas = parsed.data;

  // Enforce the requested count: trim extras, or fail when the model returned
  // fewer than requested (a near-empty set is not usable for targeting).
  if (result.personas.length < params.count) {
    throw new PersonaError(
      `Persona generation returned ${result.personas.length} personas, expected ${params.count}`,
      "COUNT_MISMATCH",
    );
  }

  return result.personas.slice(0, params.count);
}
