import { MarketingAuditSchema, type AuditScores, type MarketingAuditResult, type ScrapeResult } from "./types";
import { buildAuditPrompt, MARKETING_STRATEGIST_SYSTEM_PROMPT } from "./audit-prompt";

// ─── Audit engine ─────────────────────────────────────────────────────────────
// Provider-agnostic (Zod only, like the interview engine): the caller injects a
// thin generateStructuredOutput function, usually backed by an LLMGateway.

/** Matches the signature of LLMGateway.generateStructuredOutput so the gateway
 *  can be passed directly (no adapter needed). Distinct from the interview
 *  engine's GenerateStructuredOutput, which types its schema as z.ZodType<T>. */
export type AuditGenerateStructuredOutput = <T>(prompt: string, schema: unknown) => Promise<T>;

export interface RunAuditParams {
  /** Typed, validated scrape output (see scraper). */
  scraped: ScrapeResult;
  /** Optional business context: a BrainSnapshot, raw Prisma BusinessBrain row, or nothing. */
  brain?: unknown;
  generateStructuredOutput: AuditGenerateStructuredOutput;
}

export class AuditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuditError";
  }
}

/** Round to integer and clamp into 0-100, tolerating LLM slop. */
export function clampScores(scores: AuditScores): AuditScores {
  const clamp = (value: number): number => {
    const rounded = Math.round(value);
    return Math.min(100, Math.max(0, rounded));
  };

  return {
    brand: clamp(scores.brand),
    content: clamp(scores.content),
    website: clamp(scores.website),
    seo: clamp(scores.seo),
    conversion: clamp(scores.conversion),
    social: clamp(scores.social),
  };
}

/** Run a full marketing audit for a scraped website. Validates + clamps output. */
export async function runAudit(params: RunAuditParams): Promise<MarketingAuditResult> {
  const prompt = [
    MARKETING_STRATEGIST_SYSTEM_PROMPT,
    "",
    buildAuditPrompt(params.scraped, params.brain),
  ].join("\n");

  let raw: unknown;
  try {
    raw = await params.generateStructuredOutput(prompt, MarketingAuditSchema);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new AuditError(`Audit generation failed: ${message}`);
  }

  const parsed = MarketingAuditSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AuditError(`Audit output failed validation: ${parsed.error.message}`);
  }

  return {
    ...parsed.data,
    scores: clampScores(parsed.data.scores),
  };
}