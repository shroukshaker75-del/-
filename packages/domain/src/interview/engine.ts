import {
  calculateBusinessBrainCompleteness,
  type CompletenessResult,
} from "../business-brain/completeness";
import { sortConcernsByPriority } from "./concerns";
import { extractDeterministicFacts, mergeFacts, hasFacts, type InterviewFacts } from "./facts";
import { extractFactsFromAnswer } from "./parser";
import {
  buildKnownFactsSummary,
  buildQuestionPrompt,
  buildReplyPrompt,
  buildWrapUpPrompt,
  INTERVIEWER_SYSTEM_PROMPT,
  INTERVIEW_WRAP_UP_SYSTEM_PROMPT,
} from "./prompts";
import { buildCompletenessInput, type BrainSnapshot } from "./snapshot";
import type {
  InterviewLLMFunctions,
  InterviewMessage,
  NextQuestionResult,
  ProcessAnswerResult,
} from "./types";

export interface InterviewEngineOptions {
  /** Injected LLM functions (typically backed by an LLMGateway). */
  llm: InterviewLLMFunctions;
  /** Current Business Brain snapshot (server-loaded or client-supplied). */
  brain?: BrainSnapshot | null;
  /** Cumulative facts collected so far (round-tripped between requests). */
  facts?: InterviewFacts;
  /** Topics already asked (round-tripped between requests). */
  askedTopics?: string[];
  /** Topics the owner admitted not knowing. */
  unknownTopics?: string[];
  /** Topics flagged for external research (round-tripped between requests). */
  researchableTopics?: string[];
  /** How many missing topics to ask about per turn (quick mode). More topics
   *  per turn = fewer LLM calls for a complete interview. Clamped to 1–5. */
  topicsPerTurn?: number;
}

/**
 * State machine driving the AI business interview.
 *
 * The engine is intentionally dependency-free (Zod only): the LLM is injected
 * so the same logic runs in the web app, the worker, or a CLI. It maintains the
 * ask-set (never repeating a topic), merges extracted facts, and recomputes the
 * deterministic completeness score as the interview progresses.
 */
export class InterviewEngine {
  private readonly llm: InterviewLLMFunctions;
  private readonly brain: BrainSnapshot | null;
  private facts: InterviewFacts;

  private readonly askedTopics: Set<string>;
  private unknownTopics: string[];
  private researchableTopics: string[];
  private readonly topicsPerTurn: number;

  constructor(options: InterviewEngineOptions) {
    this.llm = options.llm;
    this.brain = options.brain ?? null;
    this.facts = options.facts && Object.keys(options.facts).length ? { ...options.facts } : {};
    this.topicsPerTurn = Math.min(5, Math.max(1, Math.floor(options.topicsPerTurn ?? 1)));
    this.askedTopics = new Set(
      (options.askedTopics ?? []).map((t) => t.trim()).filter((t) => t.length > 0),
    );
    this.unknownTopics = [...(options.unknownTopics ?? [])];
    this.researchableTopics = [...(options.researchableTopics ?? [])];
  }

  /** Current deterministic completeness for the brain + facts. */
  progress(): CompletenessResult {
    return calculateBusinessBrainCompleteness(
      buildCompletenessInput(this.brain, this.facts),
    );
  }

  /** Cumulative facts known so far. */
  getFacts(): InterviewFacts {
    return { ...this.facts };
  }

  getAskedTopics(): string[] {
    return [...this.askedTopics];
  }

  getUnknownTopics(): string[] {
    return [...this.unknownTopics];
  }

  getResearchableTopics(): string[] {
    return [...this.researchableTopics];
  }

  /**
  * Generates the next question(s) about the highest-priority missing concerns
  * that have not been asked yet (up to `topicsPerTurn` in quick mode).
  */
  async nextQuestion(
    context: { messages?: InterviewMessage[] } = {},
  ): Promise<NextQuestionResult> {
    const topics = this.pickNextTopics();
    if (topics.length === 0) {
      // Nothing missing — fall back to a wrap-up prompt instead of a hard error.
      const prompt = buildWrapUpPrompt();
      const question = await this.llm.generateText(prompt, {
        system: INTERVIEW_WRAP_UP_SYSTEM_PROMPT,
        maxTokens: 200,
      });
      return { question, topic: "wrap-up", askedTopics: this.getAskedTopics() };
    }

    const question = await this.generateQuestion(topics, context.messages ?? []);
    for (const t of topics) this.askedTopics.add(t.trim());

    return { question, topic: topics[0] ?? "wrap-up", askedTopics: this.getAskedTopics() };
  }

  /**
   * Processes a user answer: extracts facts, merges them, updates the ask-set,
   * re-computes completeness, and generates the natural-language reply that
   * acknowledges the answer and asks the next question (or wraps up).
   */
  async processAnswer(
    answer: string,
    context: { messages?: InterviewMessage[] } = {},
  ): Promise<ProcessAnswerResult> {
    const messages = context.messages ?? [];
    // `messages` is already chronologically ordered (interleaved user/assistant).
    // The last user message is the one being processed — drop it and hand the
    // rest through in original order so the extractor sees a faithful transcript.
    const lastUserIndex = messages.reduce(
      (last, m, index) => (m.role === "user" ? index : last),
      -1,
    );
    const conversation = messages.filter((_, index) => index !== lastUserIndex);

    // Pre-compute the next topics so the SINGLE merged call (parse + reply in
    // one structured output) knows what to ask about — halving per-turn usage.
    // In quick mode several topics ride along in one call instead of one call
    // each, which is where the biggest token saving comes from.
    const preMergeCompleteness = this.progress();
    const preMergeMissing = sortConcernsByPriority(
      preMergeCompleteness.missingItems.filter(
        (item) => !this.askedTopics.has(item.trim()),
      ),
    ).slice(0, this.topicsPerTurn);

    // 1. Structured extraction + reply generation in ONE call.
    const parse = await extractFactsFromAnswer(this.llm, answer, {
      askedTopic: null,
      concernLabels: preMergeCompleteness.missingItems,
      conversation,
      nextTopicLabels: preMergeMissing.length > 0 ? preMergeMissing : ["wrap-up"],
      profileSummary: buildKnownFactsSummary(this.brain, this.facts),
    });

    // 2. Merge facts + track unknowns/researchables. Deterministic fields
    // (email/phone/URL) are extracted in code as a safety net so an LLM
    // extraction miss can never drop a trivially-patterned fact.
    const deterministic = extractDeterministicFacts(answer);
    const mergedParseFacts = mergeFacts(parse.facts, deterministic);
    if (parse.needsFollowUp && !hasFacts(mergedParseFacts)) {
      // Answer was unusable — the merged call already wrote the clarification
      // request in `reply`; no second LLM call needed.
      return {
        reply: parse.reply,
        updatedFacts: this.getFacts(),
        completeness: this.progress(),
        topic: null,
        unknownTopics: this.getUnknownTopics(),
        researchableTopics: this.getResearchableTopics(),
        askedTopics: this.getAskedTopics(),
      };
    }

    this.facts = mergeFacts(this.facts, mergedParseFacts);
    const addressed = normalizeTopic(parse.topic);
    if (addressed) {
      this.askedTopics.add(addressed);
    }
    for (const t of parse.unknownTopics) {
      const normalized = normalizeTopic(t);
      if (normalized) {
        this.askedTopics.add(normalized);
        this.unknownTopics.push(normalized);
      }
    }
    for (const t of parse.researchableTopics) {
      const normalized = t.trim();
      if (normalized) this.researchableTopics.push(normalized);
    }

    const completeness = this.progress();
    const nextTopics = this.pickNextTopics();

    if (nextTopics.length === 0) {
      // All done — the merged call's reply already wraps up (it was told the
      // next topic was "wrap-up"). No extra call.
      return {
        reply: parse.reply,
        updatedFacts: this.getFacts(),
        completeness,
        topic: addressed,
        unknownTopics: this.getUnknownTopics(),
        researchableTopics: this.getResearchableTopics(),
        askedTopics: this.getAskedTopics(),
      };
    }

    for (const t of nextTopics) this.askedTopics.add(t.trim());

    // 3. The merged call generated the reply (acknowledgment + next
    // question(s) about the pre-computed topics). If the topic list shifted
    // between the pre-merge and post-merge computation, prefer a targeted
    // regeneration — but only in that rare mismatch case.
    if (joinTopics(nextTopics) !== joinTopics(preMergeMissing)) {
      const regenerated = await this.generateReply(
        parse,
        nextTopics,
        answer,
        messages,
      );
      return {
        reply: regenerated,
        updatedFacts: this.getFacts(),
        completeness,
        topic: addressed,
        unknownTopics: this.getUnknownTopics(),
        researchableTopics: this.getResearchableTopics(),
        askedTopics: this.getAskedTopics(),
      };
    }

    return {
      reply: parse.reply,
      updatedFacts: this.getFacts(),
      completeness,
      topic: addressed,
      unknownTopics: this.getUnknownTopics(),
      researchableTopics: this.getResearchableTopics(),
      askedTopics: this.getAskedTopics(),
    };
  }

  // ─── Internals ───────────────────────────────────────────────────────────────

  private pickNextTopics(): string[] {
    const { missingItems } = this.progress();
    return sortConcernsByPriority(missingItems)
      .filter((item) => !this.askedTopics.has(item.trim()))
      .slice(0, this.topicsPerTurn);
  }

  private async generateQuestion(
    topics: string[],
    messages: InterviewMessage[],
  ): Promise<string> {
    const prompt = buildQuestionPrompt({
      topics,
      brain: this.brain,
      facts: this.facts,
      conversation: messages,
      askedTopics: this.getAskedTopics(),
    });
    return this.llm.generateText(prompt, {
      system: INTERVIEWER_SYSTEM_PROMPT,
      maxTokens: 300,
    });
  }

  private async generateReply(
    parse: { topic: string; facts: InterviewFacts },
    nextTopics: string[],
    answer: string,
    messages: InterviewMessage[],
  ): Promise<string> {
    const prompt = buildReplyPrompt({
      answer,
      parsedSummary: summarizeParsed(parse.facts),
      topics: nextTopics,
      facts: this.facts,
      brain: this.brain,
      unanswered: missingLabels(this.progress().missingItems, this.askedTopics),
      conversation: messages,
    });
    return this.llm.generateText(prompt, {
      system: INTERVIEWER_SYSTEM_PROMPT,
      maxTokens: 400,
    });
  }

  private async generateWrapUp(
    _parse: { facts: InterviewFacts },
    _messages: InterviewMessage[],
  ): Promise<string> {
    return this.llm.generateText(buildWrapUpPrompt(), {
      system: INTERVIEW_WRAP_UP_SYSTEM_PROMPT,
      maxTokens: 300,
    });
  }

  private async generateClarification(
    facts: InterviewFacts,
    messages: InterviewMessage[],
  ): Promise<string> {
    const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
    const fallback =
      (lastAssistant?.content ?? "").slice(0, 400) ||
      "Could you tell me a bit more about your business?";
    const parsedNote = hasFacts(facts)
      ? "Some details came through but they were ambiguous."
      : "Nothing usable was extracted.";

    return this.llm.generateText(
      `A business owner gave an answer that could not be parsed. ${parsedNote}\n\n` +
        `Their answer (truncated):\n"""${fallback}"""\n\n` +
        `Politely ask them to rephrase or add one small clarifying detail. Keep it to 1-2 sentences.`,
      { system: INTERVIEWER_SYSTEM_PROMPT, maxTokens: 200 },
    );
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function normalizeTopic(topic: string | null | undefined): string {
  if (!topic) return "";
  const normalized = topic.trim();
  return normalized === "none" ? "" : normalized;
}

/** Stable comparison for pre- vs post-merge topic lists. */
function joinTopics(topics: string[]): string {
  return topics.map((t) => t.trim()).join("\n");
}

function missingLabels(
  missingItems: string[],
  askedTopics: Set<string>,
): string[] {
  return missingItems.filter((item) => !askedTopics.has(item.trim()));
}

function summarizeParsed(facts: InterviewFacts): string {
  const lines: string[] = [];
  if (facts.businessDescription) lines.push(`description: ${facts.businessDescription}`);
  if (facts.productsServices?.length)
    lines.push(`products/services: ${facts.productsServices.join(", ")}`);
  if (facts.contactEmail) lines.push(`email: ${facts.contactEmail}`);
  if (facts.contactPhone) lines.push(`phone: ${facts.contactPhone}`);
  if (facts.audience) {
    const a = facts.audience;
    const bits: string[] = [];
    if (a.ageMin != null) bits.push(`age ${a.ageMin}-${a.ageMax ?? "?"}`);
    if (a.locations?.length) bits.push(`${a.locations.join(", ")}`);
    if (a.interests?.length) bits.push(`interests: ${a.interests.join(", ")}`);
    if (bits.length) lines.push(`audience: ${bits.join("; ")}`);
  }
  if (facts.brand) {
    const b = facts.brand;
    const bits: string[] = [];
    if (b.brandName) bits.push(b.brandName);
    if (b.colors) bits.push(`colors: ${b.colors}`);
    if (b.tone) bits.push(`tone: ${b.tone}`);
    if (bits.length) lines.push(`brand: ${bits.join(", ")}`);
  }
  if (facts.competitors?.length)
    lines.push(`competitors: ${facts.competitors.map((c) => c.name).join(", ")}`);
  if (facts.marketingHistory?.length)
    lines.push(`past campaigns: ${facts.marketingHistory.map((m) => m.channel).join(", ")}`);
  return lines.join("\n");
}

// Exported for reuse in the route layer.
export { InterviewExtractionError } from "./parser";