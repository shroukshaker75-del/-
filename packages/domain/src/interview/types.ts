import { z } from "zod";

// ─── Conversation message ─────────────────────────────────────────────────────

export const InterviewMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1).max(4000),
});

export type InterviewMessage = z.infer<typeof InterviewMessageSchema>;

// ─── Injected LLM functions ───────────────────────────────────────────────────
// The domain package must stay provider-agnostic (Zod only), so callers inject
// thin functions — usually backed by an LLMGateway from @ai-marketing-os/ai.

export interface LLMTextOptions {
  system?: string;
  temperature?: number;
  maxTokens?: number;
}

export type GenerateText = (
  prompt: string,
  options?: LLMTextOptions,
) => Promise<string>;

export type GenerateStructuredOutput = <T>(
  prompt: string,
  schema: z.ZodType<T>,
  options?: { maxTokens?: number },
) => Promise<T>;

export interface InterviewLLMFunctions {
  generateText: GenerateText;
  generateStructuredOutput: GenerateStructuredOutput;
}

// ─── Engine result types ──────────────────────────────────────────────────────

export interface NextQuestionResult {
  question: string;
  topic: string;
  askedTopics: string[];
}

export interface ProcessAnswerResult {
  reply: string;
  updatedFacts: InterviewFacts;
  completeness: CompletenessResult;
  topic: string | null;
  unknownTopics: string[];
  researchableTopics: string[];
  askedTopics: string[];
}

// Local imports below to avoid a circular import chain at the type level.
import type { InterviewFacts } from "./facts";
import type { CompletenessResult } from "../business-brain/completeness";