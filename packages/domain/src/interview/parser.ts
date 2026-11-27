import { z } from "zod";
import { buildTopicLabelSchema } from "./concerns";
import { InterviewFactsSchema, type InterviewFacts } from "./facts";
import type { InterviewLLMFunctions } from "./types";

// ─── Structured output: parsed interview answer ───────────────────────────────

export interface InterviewAnswerParse {
  /** Concern label this answer addresses, or "none". */
  topic: string;
  /** Facts reliably extracted from the answer (empty object when none). */
  facts: InterviewFacts;
  /** Things the owner can't know — never re-ask these. */
  unknownTopics: string[];
  /** Items the AI should research elsewhere rather than ask about. */
  researchableTopics: string[];
  /** True when the answer was ambiguous and a follow-up is needed. */
  needsFollowUp: boolean;
  /** The strategist's next message: 1 short acknowledgment line + the next
   *  question about `nextTopic`. Generated in the SAME call as the parse —
   *  halving the interview's token usage. */
  reply: string;
}

/**
 * Builds the Zod schema for parsing an interview answer. The `topic` field is
 * constrained to the currently-known concern labels so the LLM can't invent
 * topics. `facts` is the free-form fact record. `reply` carries the next
 * strategist message so parse + reply happen in ONE call.
 */
export function buildInterviewAnswerParseSchema(
  labels: string[],
): z.ZodType<InterviewAnswerParse> {
  return z.object({
    topic: buildTopicLabelSchema(labels),
    facts: InterviewFactsSchema,
    unknownTopics: z.array(z.string().min(1).max(200)).max(20).default([]),
    researchableTopics: z.array(z.string().min(1).max(200)).max(20).default([]),
    needsFollowUp: z.boolean().default(false),
    reply: z.string().min(1).max(1200),
  }) as z.ZodType<InterviewAnswerParse>;
}

export interface ExtractFactsOptions {
  /** Label of the concern the last AI question was about (or null). */
  askedTopic: string | null;
  /** All known concern labels (used to constrain the `topic` field). */
  concernLabels: string[];
  /** Conversation transcript so far (excludes the new answer). */
  conversation: Array<{ role: "user" | "assistant"; content: string }>;
  /** The next missing topics the reply should ask about (pre-computed by the
   *  engine so the single merged call knows what to ask). More than one entry
   *  means quick mode: ask one short question per topic. */
  nextTopicLabels: string[];
  /** Compact Business Brain state summary (source of truth — replaces history). */
  profileSummary?: string;
}

/** Per-call output cap for the interview parse+reply call. Research/persona
 *  keep the gateway default (Gemini 8192) — only the interview is capped. */
export const INTERVIEW_STRUCTURED_MAX_OUTPUT = 1024;

/** Rolling window: only the most recent exchange is sent. Older turns are
 *  already merged into the Business Brain state summary below, and the current
 *  answer is always sent separately — so trimming the *history copy* only
 *  drops stale tokens, keeping per-call input flat no matter how long the
 *  interview runs. */
const CONVERSATION_WINDOW = 2;
const CONVERSATION_MSG_MAX = 150;

/** Max answer chars forwarded to the LLM. Users can still type 4000 chars —
 *  the full text is stored client-side — but only the head is needed for
 *  extraction + reply; the tail is almost always elaboration already covered
 *  by the state summary. */
const ANSWER_MAX = 1500;

/**
 * Runs the LLM structured-output pass over a single user answer and returns the
 * validated parse. Throws `InterviewExtractionError` when the provider returns
 * something that fails Zod validation.
 */
export async function extractFactsFromAnswer(
  llm: InterviewLLMFunctions,
  answer: string,
  options: ExtractFactsOptions,
): Promise<InterviewAnswerParse> {
  const schema = buildInterviewAnswerParseSchema(options.concernLabels);
  const prompt = buildParseAnswerPrompt(answer, options);

  try {
    return await llm.generateStructuredOutput<InterviewAnswerParse>(prompt, schema, {
      maxTokens: INTERVIEW_STRUCTURED_MAX_OUTPUT,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new InterviewExtractionError(detail);
  }
}

export class InterviewExtractionError extends Error {
  constructor(message: string) {
    super(`Could not parse the interview answer: ${message}`);
    this.name = "InterviewExtractionError";
  }
}

// ─── Prompt building ──────────────────────────────────────────────────────────

function buildParseAnswerPrompt(
  answer: string,
  options: ExtractFactsOptions,
): string {
  const conversation = options.conversation
    .slice(-CONVERSATION_WINDOW)
    .map((m) => {
      const content =
        m.content.length > CONVERSATION_MSG_MAX
          ? m.content.slice(0, CONVERSATION_MSG_MAX) + "…"
          : m.content;
      return `${m.role === "user" ? "Business owner" : "AI strategist"}: ${content}`;
    })
    .join("\n");

  const labels =
    options.concernLabels.length > 0
      ? options.concernLabels.map((label) => `- ${label}`).join("\n")
      : "- none";

  const nextTopics =
    options.nextTopicLabels.length > 0
      ? options.nextTopicLabels
      : ["wrap-up"];
  const nextTopicLines = nextTopics.map((label) => `- "${label}"`).join("\n");
  // Quick mode asks one short question per topic; single-topic mode keeps the
  // original conversational shape.
  const questionBit =
    nextTopics.length === 1 && nextTopics[0] !== "wrap-up"
      ? `the next question about ${nextTopicLines}`
      : nextTopics[0] === "wrap-up" && nextTopics.length === 1
        ? "a short wrap-up (thank the owner, no new questions)"
        : `ONE short question about EACH of these topics (number them):\n${nextTopicLines}`;

  const trimmedAnswer =
    answer.length > ANSWER_MAX ? answer.slice(0, ANSWER_MAX) + "…" : answer;

  return `Extract reliable business facts from the business owner's latest answer AND write the strategist's next reply.

UPDATED PROFILE (source of truth — everything learned so far; never re-ask a covered topic)
${options.profileSummary || "(nothing yet — this is the first answer)"}

CONVERSATION SO FAR (last ${CONVERSATION_WINDOW} messages, truncated — stale context only)
${conversation || "(empty — this is the first answer)"}

LATEST ANSWER FROM THE BUSINESS OWNER
"""${trimmedAnswer}"""

TASK
1. Decide which known concern label the latest answer addresses — pick EXACTLY ONE from the allowed labels below, or "none" if the answer doesn't address any.
2. Extract only facts that are actually stated or strongly implied. Never invent numbers, names, or preferences.
3. If the owner says they don't know something, put it in "unknownTopics" (info the AI cannot get another way).
4. If the owner points at something the AI could research itself (e.g. competitor websites, public pricing), put it in "researchableTopics".
5. If the answer is vague/ambiguous and you could not extract the key details for the topic the strategist asked about, set "needsFollowUp" to true and make "reply" a polite request to rephrase (1-2 sentences).
6. Otherwise, write "reply": ONE short acknowledgment of what you learned (max 1 sentence) followed by ${questionBit}. Keep the whole reply warm and conversational, max 2 sentences per question asked.
Only extract facts actually stated; omit the rest — never guess ages or numbers. "reply" must reference real facts, never invent.

ALLOWED TOPIC LABELS
${labels}

NEXT TOPIC(S) TO ASK ABOUT
${nextTopicLines}`;
}