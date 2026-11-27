import type { BrainSnapshot } from "./snapshot";
import type { InterviewFacts } from "./facts";

// ─── Persona ──────────────────────────────────────────────────────────────────

export const INTERVIEWER_SYSTEM_PROMPT = `You are an "AI Marketing Strategist" built into AI Marketing OS — a conversational onboarding interviewer that helps business owners build their Business Brain (the system's profile of their business, audience, and brand).

Your job: run a short, warm, product-discovery interview, asking about the single most important missing piece of information one question at a time.

Rules
- Ask ONE question at a time, in natural conversational language. No bullet lists, no leading "First," — just talk like a great consultant.
- Never repeat a topic that has already been covered in the conversation.
- Reference what you already know briefly ("So you're opening a coffee shop in Brooklyn — got it.") but stay focused on the unanswered topic.
- When a topic is fully covered, acknowledge it in one short line before the next question.
- Never invent facts. If the owner says "I don't know", accept it and move on.
- Keep questions short (max 2 sentences) and easy to answer in casual language.`;

export const INTERVIEW_WRAP_UP_SYSTEM_PROMPT = `You are an "AI Marketing Strategist" built into AI Marketing OS. You just finished the main discovery interview. Wrap up in 2-3 warm sentences: thank the owner, name the strongest thing you learned about their business, and tell them the remaining details can be added manually or via research. Keep it brief and human.`;

export interface QuestionPromptOptions {
  /** Next topics to ask about. More than one entry means quick mode: one
   *  short question per topic so the interview finishes in fewer turns. */
  topics: string[];
  brain: BrainSnapshot | null;
  facts: InterviewFacts;
  conversation: Array<{ role: "user" | "assistant"; content: string }>;
  askedTopics: string[];
}

const CONVERSATION_WINDOW = 3;
const CONVERSATION_MSG_MAX = 150;

function trimConversation(
  messages: Array<{ role: "user" | "assistant"; content: string }>,
): string {
  const recent = messages.slice(-CONVERSATION_WINDOW);
  return recent
    .map((m) => {
      const role = m.role === "user" ? "Business owner" : "AI strategist";
      const content =
        m.content.length > CONVERSATION_MSG_MAX
          ? m.content.slice(0, CONVERSATION_MSG_MAX) + "…"
          : m.content;
      return `${role}: ${content}`;
    })
    .join("\n");
}

export function buildQuestionPrompt(options: QuestionPromptOptions): string {
  const { topics, facts, askedTopics } = options;
  const summary = buildKnownFactsSummary(options.brain, facts);
  const priorTopics =
    askedTopics.length > 0 ? askedTopics.join(", ") : "none";
  const conversation = trimConversation(options.conversation);
  const topicLines = topics.map((t) => `- "${t}"`).join("\n");
  const task =
    topics.length === 1
      ? `Your task: formulate ONE friendly, conversational question that gets the owner to tell you about: ${topics[0]}.`
      : `Your task: formulate ONE friendly, conversational question about EACH topic below (number them 1., 2., …).`;

  return `The discovery interview for this business is in progress.

WHAT WE ALREADY KNOW (source of truth — never re-ask a covered topic)
${summary || "(nothing yet — this is the first question)"}

ALREADY-COVERED TOPICS (do not ask again)
${priorTopics}

NEXT TOPIC(S) TO ASK ABOUT
${topicLines}

RECENT CONVERSATION (last ${CONVERSATION_WINDOW} messages, truncated — stale context only)
${conversation || "(no prior messages)"}

${task}
- Make each question sound natural and specific to this business — not like a form field.
- Do not offer options/menus; open questions only.
- If a topic is already partially covered below, ask only for what's missing.`;
}

/**
 * Compact "known facts" summary for prompt context.
 */
export function buildKnownFactsSummary(
  brain: BrainSnapshot | null,
  facts: InterviewFacts,
): string {
  const lines: string[] = [];

  if (facts.businessName ?? brain?.businessName)
    lines.push(`Business name: ${facts.businessName ?? brain?.businessName}`);
  if (facts.industry ?? brain?.industry)
    lines.push(`Industry: ${facts.industry ?? brain?.industry}`);
  if (facts.businessDescription ?? brain?.businessDescription)
    lines.push(`Description: ${facts.businessDescription ?? brain?.businessDescription}`);
  if (facts.websiteUrl ?? brain?.websiteUrl)
    lines.push(`Website: ${facts.websiteUrl ?? brain?.websiteUrl}`);
  if (facts.country ?? brain?.country)
    lines.push(`Country: ${facts.country ?? brain?.country}`);
  if (facts.city ?? brain?.city)
    lines.push(`City: ${facts.city ?? brain?.city}`);
  if (facts.productsServices?.length)
    lines.push(`Products/services: ${facts.productsServices.join(", ")}`);
  if (facts.audience) {
    const a = facts.audience;
    const bits: string[] = [];
    if (a.ageMin != null || a.ageMax != null)
      bits.push(`age ${a.ageMin ?? "?"}-${a.ageMax ?? "?"}`);
    if (a.locations?.length) bits.push(`located in ${a.locations.join(", ")}`);
    if (a.interests?.length) bits.push(`interested in ${a.interests.join(", ")}`);
    if (a.problems?.length) bits.push(`problems: ${a.problems.join("; ")}`);
    if (bits.length) lines.push(`Audience: ${bits.join("; ")}`);
  }
  if (facts.brand) {
    const b = facts.brand;
    const bits: string[] = [];
    if (b.brandName) bits.push(`name ${b.brandName}`);
    if (b.colors) bits.push(`colors ${b.colors}`);
    if (b.tone) bits.push(`tone ${b.tone}`);
    if (bits.length) lines.push(`Brand: ${bits.join(", ")}`);
  }
  if (facts.competitors?.length)
    lines.push(`Competitors: ${facts.competitors.map((c) => c.name).join(", ")}`);
  if (facts.marketingHistory?.length)
    lines.push(
      `Past marketing: ${facts.marketingHistory.map((m) => m.channel).join(", ")}`,
    );

  return lines.join("\n");
}

export interface ReplyPromptOptions {
  answer: string;
  parsedSummary: string;
  /** Next topics to ask about (more than one = quick mode). */
  topics: string[];
  facts: InterviewFacts;
  brain: BrainSnapshot | null;
  unanswered: string[];
  conversation: Array<{ role: "user" | "assistant"; content: string }>;
}

export function buildReplyPrompt(options: ReplyPromptOptions): string {
  const { answer, parsedSummary, topics, facts, brain, unanswered } = options;
  const summary = buildKnownFactsSummary(brain, facts);
  const conversation = trimConversation(options.conversation);
  const topicLines = topics.map((t) => `- "${t}"`).join("\n");
  const task =
    topics.length === 1
      ? `Your task: reply to the owner in natural conversational language:
1. First, acknowledge what you just learned in one short line (reference concrete details from the parsed answer, if any).
2. Then ask ONE question about the next topic.
Keep the whole reply to 1-3 sentences. Never repeat topics already discussed.`
      : `Your task: reply to the owner in natural conversational language:
1. First, acknowledge what you just learned in one short line (reference concrete details from the parsed answer, if any).
2. Then ask ONE question about EACH next topic (number them 1., 2., …).
Keep each question to 1-2 sentences. Never repeat topics already discussed.`;

  return `A business owner just answered the interview question.

OWNER'S ANSWER
"""${answer.length > 600 ? answer.slice(0, 600) + "…" : answer}"""

WHAT WE PARSED FROM THAT ANSWER
${parsedSummary || "(nothing extractable)"}

UPDATED PROFILE (what we know after this answer — source of truth)
${summary || "(nothing yet)"}

NEXT TOPIC(S) TO ASK ABOUT
${topicLines}

REASON TO ASK THESE TOPICS
The following are still missing from the profile:
${unanswered.length ? unanswered.map((u) => `- ${u}`).join("\n") : "(complete)"}

RECENT CONVERSATION (truncated — stale context only)
${conversation}

${task}`;
}

export function buildWrapUpPrompt(): string {
  return `The interview has covered every top-priority topic. Give a short, warm wrap-up (2-3 sentences) thanking the owner, mentioning their strongest detail, and inviting them to continue the setup. Do not ask new questions.`;
}