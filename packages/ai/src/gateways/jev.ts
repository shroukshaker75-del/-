// Jev decision helper (TypeSafe Jev via Experiential gateway).
//
// Jev is a DECISION helper, not a primary chat/coding model. The coding agent
// stays on its current chat model; this module only issues snap-judgment
// requests (choice / noul / score) and returns typed answers for code to read.
// It never generates chat completions and never auto-executes a decision.
//
// Gateway override (do NOT "fix" these to the vendor defaults):
// - POST only to https://api.experientiallabs.ai/v1/systemone
// - Bearer key only from EXPERIENTIAL_API_KEY (never pasted, logged, or read
//   from a TypeSafe key). Missing key => throw and ask the operator to set it
//   locally; no live call is attempted.
// - model is sent as "jev-latest" exactly. An explicit "jev-latest:free"
//   spelling is preserved verbatim; nothing is rewritten to jev-1.x.
//
// Request shape (native JSON, no SDK, no Chat Completions / Responses /
// Messages facade, no streaming):
//   { model, state, questions }
// - state: text, object, or array. Pass a CONCISE diff + test summary, never
//   the entire repository. See buildJevReviewState().
// - questions: map keyed by caller-chosen IDs. Questions in one request are
//   INDEPENDENT: one answer is never fed into another question in the same
//   request. If a later judgment truly needs an earlier answer (to fetch more
//   state or pick new options), issue a second request from code.
//   - choice: criteria maps option name -> description (e.g. accept/review).
//   - noul: judges one proposition; optional criteria describes { true, false }.
//   - score: criteria is an ordered list of level descriptions (low -> high).
//
// Budgets (platform admission bounds, not provider limits):
// - ~32,000 input tokens shared by state + all question definitions. This is
//   NOT a total context window and NOT an output limit.
// - At most 32 questions per request, 64 options per choice, 2-10 levels per
//   score. The helper validates these before sending.
//
// Charging / safety:
// - Bounded timeout (default 30s), single attempt, NO automatic retries and NO
//   Idempotency-Key header: an unknown outcome may already be charged, so a
//   blind retry can double-charge.
// - HTTP and transport errors are surfaced with status + body excerpt.
// - Read answers by question ID (e.g. answers.review) and show the decision +
//   reported usage. Probabilities/confidence are NOT guarantees of correctness.
// - NEVER execute a returned choice, merge a change, or bypass review.
//
// Refs:
// - Native request: https://docs.typesafe.ai/introduction/quickstart
// - Input budget + primitives: https://docs.typesafe.ai/primitives
// - Skill (optional, ask before installing): https://docs.typesafe.ai/agent-skill

export const JEV_ENDPOINT = "https://api.experientiallabs.ai/v1/systemone";
export const JEV_DEFAULT_MODEL = "jev-latest";
export const JEV_FREE_MODEL = "jev-latest:free";

/** Bounded request timeout. Single attempt; no retries by design (see above). */
export const JEV_DEFAULT_TIMEOUT_MS = 30_000;

/** Platform admission bounds enforced by this helper before sending. */
export const JEV_MAX_QUESTIONS = 32;
export const JEV_MAX_CHOICE_OPTIONS = 64;
export const JEV_MIN_SCORE_LEVELS = 2;
export const JEV_MAX_SCORE_LEVELS = 10;

/**
 * Approximate input-token budget shared by state + all question definitions.
 * Not a context window, not an output limit. The estimate is chars/4 and is
 * intentionally conservative: the server counts the real tokens.
 */
export const JEV_INPUT_TOKEN_BUDGET = 32_000;

export type JevState = string | Record<string, unknown> | unknown[];
export type JevRichText = string | Record<string, unknown> | unknown[];

export interface JevChoiceQuestion {
  type: "choice";
  instructions: JevRichText;
  criteria: Record<string, JevRichText | null>;
}

export interface JevNoulCriteria {
  true: JevRichText;
  false: JevRichText;
}

export interface JevNoulQuestion {
  type: "noul";
  instructions: JevRichText;
  criteria?: JevNoulCriteria;
}

export interface JevScoreQuestion {
  type: "score";
  instructions: JevRichText;
  criteria: JevRichText[];
}

export type JevQuestion = JevChoiceQuestion | JevNoulQuestion | JevScoreQuestion;
export type JevQuestions = Record<string, JevQuestion>;

export interface JevChoiceAnswer {
  type: "choice";
  choice: string;
  confidence: number;
  probabilities: Record<string, number>;
}

export interface JevScoreAnswer {
  type: "score";
  score: number;
  confidence: number;
  legend: Record<string, JevRichText>;
  probabilities: Record<string, number>;
}

export interface JevNoulAnswer {
  type: "noul";
  noul: number;
}

export type JevAnswer = JevChoiceAnswer | JevScoreAnswer | JevNoulAnswer;

export interface JevUsage {
  input_tokens: number;
  output_tokens: number;
}

export interface JevResponse {
  model: string;
  answers: Record<string, JevAnswer>;
  usage: JevUsage;
}

export interface AskJevOptions {
  /** Defaults to "jev-latest". "jev-latest:free" is preserved verbatim. */
  model?: string;
  /** Bounded timeout in ms. Defaults to 30s. No retries regardless. */
  timeoutMs?: number;
  /** Override for tests only. Defaults to globalThis.fetch. */
  fetchImpl?: typeof fetch;
  /** Skip the ~32k input-budget estimate check. Default false. */
  skipBudgetCheck?: boolean;
}

/** Read the Bearer key from the environment only. Never log or echo it. */
export function getExperientialKey(): string {
  const key = process.env.EXPERIENTIAL_API_KEY?.trim();
  if (!key) {
    throw new Error(
      "EXPERIENTIAL_API_KEY is not set in this environment, so no live Jev call was attempted. " +
        "Set it locally (e.g. PowerShell: $env:EXPERIENTIAL_API_KEY=\"...\" / bash: export EXPERIENTIAL_API_KEY=...) " +
        "and re-run. Do not paste the key into chat, logs, or files.",
    );
  }
  return key;
}

function isNonEmptyRichText(value: unknown): boolean {
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (value && typeof value === "object") return Object.keys(value as object).length > 0;
  return false;
}

function describeWhere(questionId: string): string {
  return `questions["${questionId}"]`;
}

/** Validate gateway admission bounds. Throws with a targeted message. */
export function validateJevRequest(
  model: string,
  state: JevState,
  questions: JevQuestions,
): void {
  if (model !== JEV_DEFAULT_MODEL && model !== JEV_FREE_MODEL) {
    throw new Error(
      `Jev model must be "${JEV_DEFAULT_MODEL}" exactly (or "${JEV_FREE_MODEL}" when the :free spelling was selected). Got "${model}". Jev is a decision helper, not a chat model; do not substitute another id.`,
    );
  }
  if (state === undefined || state === null) {
    throw new Error("Jev state is required: pass a concise diff + test summary (text, object, or array), not the entire repository.");
  }
  if (typeof state === "string" && state.trim().length === 0) {
    throw new Error("Jev state must not be an empty string: pass a concise diff + test summary.");
  }
  // Must be JSON-serializable; the gateway takes JSON only.
  try {
    JSON.stringify(state);
    JSON.stringify(questions);
  } catch {
    throw new Error("Jev state/questions must be JSON-serializable.");
  }

  const ids = Object.keys(questions ?? {});
  if (ids.length === 0) {
    throw new Error("Jev questions is empty: ask at least one independent question.");
  }
  if (ids.length > JEV_MAX_QUESTIONS) {
    throw new Error(
      `Too many Jev questions: got ${ids.length}, gateway limit is ${JEV_MAX_QUESTIONS} per request. Split into two requests.`,
    );
  }

  for (const id of ids) {
    const q = questions[id] as JevQuestion | undefined;
    if (!q || typeof q !== "object") {
      throw new Error(`${describeWhere(id)} must be an object with type + instructions.`);
    }
    if (q.type !== "choice" && q.type !== "noul" && q.type !== "score") {
      throw new Error(`${describeWhere(id)}.type must be "choice", "noul", or "score". Got ${(q as { type?: unknown }).type}.`);
    }
    if (!isNonEmptyRichText((q as { instructions?: unknown }).instructions)) {
      throw new Error(`${describeWhere(id)}.instructions is required: write the full question even when the ID looks self-explanatory.`);
    }
    if (q.type === "choice") {
      const criteria = (q as JevChoiceQuestion).criteria;
      if (!criteria || typeof criteria !== "object" || Array.isArray(criteria)) {
        throw new Error(`${describeWhere(id)}.criteria must be a map of option -> description (e.g. { accept: "...", review: "..." }).`);
      }
      const options = Object.keys(criteria);
      if (options.length < 2) {
        throw new Error(`${describeWhere(id)}.criteria needs at least 2 options (e.g. accept/review); got ${options.length}.`);
      }
      if (options.length > JEV_MAX_CHOICE_OPTIONS) {
        throw new Error(
          `${describeWhere(id)}.criteria has ${options.length} options; gateway limit is ${JEV_MAX_CHOICE_OPTIONS} per choice.`,
        );
      }
    }
    if (q.type === "score") {
      const criteria = (q as JevScoreQuestion).criteria;
      if (!Array.isArray(criteria)) {
        throw new Error(`${describeWhere(id)}.criteria must be an ordered list of level descriptions (low -> high).`);
      }
      if (criteria.length < JEV_MIN_SCORE_LEVELS || criteria.length > JEV_MAX_SCORE_LEVELS) {
        throw new Error(
          `${describeWhere(id)}.criteria needs ${JEV_MIN_SCORE_LEVELS}-${JEV_MAX_SCORE_LEVELS} levels; got ${criteria.length}.`,
        );
      }
    }
    if (q.type === "noul" && (q as JevNoulQuestion).criteria !== undefined) {
      const criteria = (q as JevNoulQuestion).criteria as JevNoulCriteria;
      if (
        !criteria ||
        typeof criteria !== "object" ||
        Array.isArray(criteria) ||
        !isNonEmptyRichText(criteria.true) ||
        !isNonEmptyRichText(criteria.false)
      ) {
        throw new Error(`${describeWhere(id)}.criteria, when present, must describe { true: "...", false: "..." }.`);
      }
    }
  }
}

/**
 * Conservative input estimate (chars/4 over the JSON-encoded state + questions).
 * Covers the ~32k shared budget only; output tokens are reported by the server.
 */
export function estimateJevInputTokens(state: JevState, questions: JevQuestions): number {
  const json = JSON.stringify({ state, questions }) ?? "";
  return Math.ceil(json.length / 4);
}

export function assertJevInputBudget(state: JevState, questions: JevQuestions, budget = JEV_INPUT_TOKEN_BUDGET): void {
  const estimate = estimateJevInputTokens(state, questions);
  if (estimate > budget) {
    throw new Error(
      `Jev input estimate ~${estimate} tokens exceeds the ~${budget} shared budget for state + question definitions ` +
        `(not a context window / output limit). Trim to a concise diff + test summary before sending.`,
    );
  }
}

export interface JevReviewStateInput {
  /** Concise unified diff (truncated to fit the budget). */
  diff: string;
  /** Concise test summary: command, pass/fail counts, failures (truncated). */
  testSummary: string;
  /** Optional short notes (e.g. risk areas, files touched). */
  notes?: string;
}

const REVIEW_DIFF_MAX_CHARS = 12_000;
const REVIEW_SUMMARY_MAX_CHARS = 4_000;
const REVIEW_NOTES_MAX_CHARS = 2_000;

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return text.slice(0, maxChars) + `\n…[truncated ${text.length - maxChars} chars to fit the ~32k shared input budget]`;
}

/**
 * Build a concise review state object (never the whole repo). Keeps the
 * payload inside the shared input budget by truncating each part.
 */
export function buildJevReviewState(input: JevReviewStateInput): Record<string, string> {
  return {
    diff: truncateText(input.diff, REVIEW_DIFF_MAX_CHARS),
    test_summary: truncateText(input.testSummary, REVIEW_SUMMARY_MAX_CHARS),
    ...(input.notes ? { notes: truncateText(input.notes, REVIEW_NOTES_MAX_CHARS) } : {}),
  };
}

/** Example independent review questions: one answer is never input to another. */
export function defaultJevReviewQuestions(): JevQuestions {
  return {
    review: {
      type: "choice",
      instructions: "Given the diff and test summary in the state, should this change be accepted as-is or sent back for review?",
      criteria: {
        accept: "Diff is small, focused, tests pass, and no unresolved risk is visible in the state.",
        review: "Needs a human review: failing tests, unclear risk, missing coverage, or anything suspicious in the diff.",
      },
    },
    safe_to_land: {
      type: "noul",
      instructions: "The state shows the change is safe to land without further human review.",
      criteria: {
        true: "Tests pass and the diff shows no risky, security-sensitive, or data-loss-relevant change.",
        false: "Tests fail, are missing, or the diff suggests risk that needs a human.",
      },
    },
    risk: {
      type: "score",
      instructions: "How risky is this change based on the diff and test summary?",
      criteria: [
        "Low risk: tiny, well-tested, easily reversible change.",
        "Medium risk: touches shared logic or has partial test coverage.",
        "High risk: broad, security/data-sensitive, or failing/untested change.",
      ],
    },
  };
}

function validateJevResponseShape(raw: unknown): asserts raw is JevResponse {
  const r = raw as Partial<JevResponse>;
  if (!r || typeof r !== "object" || !r.answers || typeof r.answers !== "object") {
    throw new Error("Jev response had no answers map; not reading a decision from it.");
  }
  const usage = r.usage as Partial<JevUsage> | undefined;
  if (!usage || typeof usage.input_tokens !== "number" || typeof usage.output_tokens !== "number") {
    throw new Error("Jev response had no numeric usage.input_tokens/usage.output_tokens; not reading a decision from it.");
  }
}

/**
 * Single native JSON POST to the Experiential gateway. One attempt only: no
 * retries, no Idempotency-Key, bounded AbortController timeout. Surfaces HTTP
 * (status + body excerpt) and transport/abort errors to the caller.
 */
export async function askJev(state: JevState, questions: JevQuestions, options: AskJevOptions = {}): Promise<JevResponse> {
  const model = options.model ?? JEV_DEFAULT_MODEL;
  validateJevRequest(model, state, questions);
  if (!options.skipBudgetCheck) assertJevInputBudget(state, questions);

  const key = getExperientialKey();
  const timeoutMs = options.timeoutMs ?? JEV_DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let res: Response;
    try {
      res = await fetchImpl(JEV_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        // Deliberately no Idempotency-Key and no retry: an unknown outcome may
        // already be charged. This endpoint does not stream and has no Chat
        // Completions / Responses / Messages facade.
        body: JSON.stringify({ model, state, questions }),
        signal: controller.signal,
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(`Jev request transport error (single attempt, no retry): ${reason}`);
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      const excerpt = body.length > 500 ? body.slice(0, 500) + "…[truncated]" : body;
      throw new Error(`Jev request failed: HTTP ${res.status} ${res.statusText}. Body: ${excerpt || "(empty)"}`);
    }
    const raw: unknown = await res.json();
    validateJevResponseShape(raw);
    return raw;
  } finally {
    clearTimeout(timer);
  }
}

/** Read one answer by the question ID chosen in the request. */
export function readJevAnswer(response: JevResponse, questionId: string): JevAnswer {
  const answer = response.answers[questionId];
  if (!answer) {
    throw new Error(`Jev response has no answer for question ID "${questionId}". Available: ${Object.keys(response.answers).join(", ") || "(none)"}.`);
  }
  return answer;
}

function formatAnswer(questionId: string, answer: JevAnswer): string {
  if (answer.type === "choice") {
    return `${questionId}: choice=${answer.choice} (confidence ${answer.confidence}, probabilities ${JSON.stringify(answer.probabilities)})`;
  }
  if (answer.type === "score") {
    return `${questionId}: score=${answer.score} (confidence ${answer.confidence}, probabilities ${JSON.stringify(answer.probabilities)})`;
  }
  return `${questionId}: noul=${answer.noul}`;
}

/**
 * Human-readable decision + reported usage. States explicitly that
 * probabilities/confidence are not guarantees and that the caller must not
 * auto-execute, auto-merge, or bypass review on the basis of this output.
 */
export function formatJevResult(response: JevResponse): string {
  const lines = Object.entries(response.answers).map(([id, answer]) => `answers.${formatAnswer(id, answer)}`);
  return [
    `model: ${response.model}`,
    ...lines,
    `usage: input_tokens=${response.usage.input_tokens} output_tokens=${response.usage.output_tokens}`,
    "Note: probabilities and confidence are not guarantees of correctness.",
    "Decision helper only: do not execute the returned choice, merge a change, or bypass review automatically.",
  ].join("\n");
}
