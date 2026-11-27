import {
  ReportContentSchema,
  type ReportContent,
  type ReportTypeValue,
} from "./types";
import {
  MARKET_RESEARCH_ANALYST_SYSTEM_PROMPT,
  buildResearchPrompt,
  buildSynthesisPrompt,
} from "./prompt";
import { capPromptText, sanitizePromptField } from "../prompt-utils";

// ─── Research engine ─────────────────────────────────────────────────────────
// Provider-agnostic (Zod only, like the audit engine): the caller injects
// generateText + generateStructuredOutput functions, usually backed by an
// LLMGateway. Two-phase on purpose: JSON mode and Google Search grounding
// cannot be combined in one Gemini call, so phase 1 gathers grounded research
// as narrative and phase 2 synthesizes it into validated structured JSON.

/**
 * Cap on the phase-1 narrative passed to phase 2 (chars).
 *
 * The narrative IS phase 2's prompt, so every character here is billed twice
 * per report — once on the full-tier generation, once on every synthesis call.
 * Measured phase-1 output averaged ~1,400 tokens, so 12k chars (~3k tokens)
 * never truncates in practice while halving the worst case against the
 * previous 24k.
 */
const NARRATIVE_MAX_CHARS = 12000;

/** Matches the signature of LLMGateway.generateText so the gateway can be
 *  passed directly (no adapter needed). Usage is optional (present when the
 *  injected gateway reports it) and is surfaced in ResearchResult. */
export type ResearchGenerateText = (
  prompt: string,
  options?: { system?: string; temperature?: number; maxTokens?: number },
) => Promise<{
  text: string;
  sources?: Array<{ title: string; uri: string }>;
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
}>;

/** Matches the signature of LLMGateway.generateStructuredOutput so the gateway
 *  can be passed directly (no adapter needed). `maxTokens` is forwarded so the
 *  engine — not the gateway default — owns the output cap. */
export type ResearchGenerateStructuredOutput = <T>(
  prompt: string,
  schema: unknown,
  options?: { maxTokens?: number },
) => Promise<T>;

export class ResearchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ResearchError";
  }
}

export interface RunResearchParams {
  /** Which research report to produce (MARKET / COMPETITOR / CUSTOMER / TREND / SEO). */
  type: ReportTypeValue;
  /** Optional business context: a BrainSnapshot, raw Prisma BusinessBrain row, or nothing. */
  brain?: unknown;
  /** Optional focus notes from the user (e.g. "focus on pricing in the EU"). */
  notes?: string;
  generateText: ResearchGenerateText;
  generateStructuredOutput: ResearchGenerateStructuredOutput;
}

export interface ResearchResult {
  /** Validated, structured report content. */
  content: ReportContent;
  /** One-paragraph plain-language summary of the report. */
  summary: string;
  /** Grounding citations collected during phase 1 (may be empty). */
  sources: Array<{ title: string; uri: string }>;
}

/**
 * Phase-1 output cap. Generous for the research narrative, but deliberately
 * well under the gateway default: the narrative is re-sent verbatim as phase
 * 2's prompt, so an unbounded phase 1 is the most expensive single input in
 * the whole research path. The synthesis prompt also asks for a tight report,
 * so nothing legitimate is lost.
 */
const NARRATIVE_MAX_TOKENS = 4096;

/**
 * Phase-2 output cap. Bounded by `ReportContentSchema` (10 sections × ≤4 items
 * × ≤220 chars) so a compliant report lands near 2,500 tokens; 8192 is the
 * ceiling before truncation, and truncation here used to surface only as a
 * validation failure that had already spent the full prompt.
 */
const SYNTHESIS_MAX_TOKENS = 8192;

/** Run one market-research report. Two phases: narrative → structured JSON. */
export async function runResearch(
  params: RunResearchParams,
): Promise<ResearchResult> {
  const researchPrompt = buildResearchPrompt(
    params.type,
    params.brain,
    sanitizePromptField(params.notes) ?? undefined,
  );

  // Phase 1: grounded research narrative (search grounding lives in the
  // caller's generateText — e.g. GeminiGateway.generateTextWithSearch).
  let narrative: string;
  let sources: Array<{ title: string; uri: string }> = [];
  try {
    const phase1 = await params.generateText(researchPrompt, {
      system: MARKET_RESEARCH_ANALYST_SYSTEM_PROMPT,
      temperature: 0.4,
      maxTokens: NARRATIVE_MAX_TOKENS,
    });
    narrative = phase1.text;
    sources = phase1.sources ?? [];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ResearchError(`Research generation failed: ${message}`);
  }

  if (narrative.trim().length === 0) {
    throw new ResearchError("Research generation returned an empty narrative");
  }

  // Phase 2: synthesize the narrative into the structured report.
  // The narrative is capped: synthesis needs the findings, not every word,
  // and phase-2 runs on the lite tier where input tokens dominate cost.
  // Note: buildSynthesisPrompt already includes the system-prompt role header,
  // so we do NOT prepend MARKET_RESEARCH_ANALYST_SYSTEM_PROMPT here (would
  // duplicate ~75 tokens).
  const synthesisPrompt = buildSynthesisPrompt(
    params.type,
    capPromptText(narrative, NARRATIVE_MAX_CHARS),
  );

  let raw: unknown;
  try {
    raw = await params.generateStructuredOutput(synthesisPrompt, ReportContentSchema, {
      maxTokens: SYNTHESIS_MAX_TOKENS,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ResearchError(`Research synthesis failed: ${message}`);
  }

  const parsed = ReportContentSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ResearchError(`Research output failed validation: ${parsed.error.message}`);
  }

  return {
    content: parsed.data,
    summary: buildSummary(parsed.data),
    sources,
  };
}

/** Compose the plain-language summary from the section summaries. */
function buildSummary(content: ReportContent): string {
  const parts = [
    content.marketSize.summary,
    content.growthOpportunities[0]?.summary,
    content.customerSegments[0]?.summary,
    content.topCompetitors[0]?.summary,
    content.painPoints[0]?.summary,
  ].filter((part): part is string => Boolean(part && part.trim().length > 0));

  if (parts.length === 0) return "Research completed.";
  return parts.join(" ");
}
