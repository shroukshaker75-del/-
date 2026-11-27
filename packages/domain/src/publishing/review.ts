import {
  ContentReviewSchema,
  type ContentReview,
} from "./types";

// ─── Feature 20: AI review gate ───────────────────────────────────────────────
// Scores draft copy against platform best-practice + the brand's own evidence
// layer, one structured call with a single repair pass (mirror repurpose/engine).
// Provider-agnostic: the worker supplies `generateStructuredOutput`.

export type ReviewGenerateStructuredOutput = <T>(
  prompt: string,
  schema: unknown,
) => Promise<T>;

export class ReviewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReviewError";
  }
}

// ─── Prompt layers ────────────────────────────────────────────────────────────

/** The copy being reviewed (the saved ContentAsset row, flattened). */
export interface ReviewTargetAsset {
  type: string;
  tone: string;
  hook: string;
  /** The full copy body. */
  body: string;
  /** 1-3 sentence why/pillar justification. */
  pillar: string;
  why: string;
  meta?: Record<string, unknown>;
}

/** Destination channel context (from the selected SocialAccount). */
export interface ReviewTargetChannel {
  platform: string;
  displayName?: string;
  audienceNote?: string;
}

export interface ReviewPromptLayers {
  asset: ReviewTargetAsset;
  /** Where the copy is headed (nil = general draft). */
  channel?: ReviewTargetChannel | null;
  /** Optional campaign the slots belong to. */
  campaignName?: string;
  /** Extra house rules (e.g. platform length limits). */
  rules?: string[];
}

export const REVIEW_SYSTEM_PROMPT = `You are a senior social-media editor performing a structured AI review of generated marketing copy BEFORE human approval.

Judge the copy for:
1. Hook strength — does the first line stop the scroll within the platform's character reality?
2. Body clarity — is the message concrete, benefit-led, and free of vague filler ("it's popular", "we're great")?
3. Voice fit — does the tone match the requested tone and the brand/audience evidence?
4. Platform fit — does the length/format suit the destination channel (or the generic 1-3 minute video format when unknown)?
5. CTA quality — if an explicit CTA is expected, is it crisp; if not, is the implied next step obvious?
6. Completeness — are copy, subject/heading (if any), and hashtags coherent together?

Be specific and brutal but fair: EVERY issue must be actionable. If there is nothing wrong, verdict is PASS with few or no issues. Never fabricate reasons to change good copy.`;

export function buildReviewPrompt(layers: ReviewPromptLayers): string {
  const channel = layers.channel
    ? `  destination platform: ${layers.channel.platform}${
        layers.channel.displayName ? ` (account: ${layers.channel.displayName})` : ""
      }\n  audience note: ${layers.channel.audienceNote ?? "not provided"}`
    : "  destination: general (channel not selected yet)";

  const lines: string[] = [
    REVIEW_SYSTEM_PROMPT,
    "",
    "=== COPY TO REVIEW ===",
    `asset type: ${layers.asset.type}`,
    `requested tone: ${layers.asset.tone}`,
    `pillar: ${layers.asset.pillar}`,
    channel,
    ...(layers.campaignName ? [`campaign: ${layers.campaignName}`] : []),
    ...(layers.rules ? layers.rules.map((rule) => `house rule: ${rule}`) : []),
    "",
    "--- hook ---",
    layers.asset.hook,
    "--- body ---",
    layers.asset.body,
    "--- why (self-justification given to the generator) ---",
    layers.asset.why,
    ...(layers.asset.meta
      ? ["", "--- meta (type-specific fields) ---", JSON.stringify(layers.asset.meta)]
      : []),
    "",
    "=== OUTPUT ===",
    `Return STRICT JSON matching: ` +
      `{ "score": <int 0-100>, "verdict": "PASS"|"REVISE", ` +
      `"issues": [{ "severity": "LOW"|"MEDIUM"|"HIGH", "message": <string>, "suggestion": <string>? }], ` +
      `"strengths": [<up to 6 short strings>], "summary": <string>` + ` }`,
    "PASS when the copy is release-ready. REVISE when any issue is MEDIUM/HIGH.",
  ];

  return lines.join("\n");
}

// ─── Engine ───────────────────────────────────────────────────────────────────

export interface ReviewAssetParams {
  layers: ReviewPromptLayers;
  generateStructuredOutput: ReviewGenerateStructuredOutput;
}

export async function reviewAsset(
  params: ReviewAssetParams,
): Promise<ContentReview> {
  return withRepair(
    params.layers,
    params.generateStructuredOutput,
    (issues) => new ReviewError(`AI review failed validation (after repair): ${issues}`),
  );
}

async function withRepair(
  layers: ReviewPromptLayers,
  generateStructuredOutput: ReviewGenerateStructuredOutput,
  makeError: (issues: string) => ReviewError,
): Promise<ContentReview> {
  const prompt = buildReviewPrompt(layers);
  let parsed: ReturnType<typeof ContentReviewSchema.safeParse> | null = null;
  let firstFailure: string | null = null;

  try {
    const raw = await generateStructuredOutput(prompt, ContentReviewSchema);
    parsed = ContentReviewSchema.safeParse(raw);
    if (parsed.success) {
      return normalize(parsed.data);
    }
    firstFailure = formatIssues(parsed.error.issues);
  } catch (error) {
    firstFailure = error instanceof Error ? error.message : String(error);
  }

  const repairPrompt =
    `${prompt}\n\n=== YOUR PREVIOUS ATTEMPT FAILED — FIX IT ===\n` +
    `The previous attempt produced this failure:\n${firstFailure}\n\n` +
    `Return the FULL corrected output as STRICT JSON — same keys, same rules, ` +
    `every constraint above satisfied exactly. Do not apologize or explain.`;

  let repairedRaw: unknown;
  try {
    repairedRaw = await generateStructuredOutput(repairPrompt, ContentReviewSchema);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ReviewError(`AI review generation failed: ${message}`);
  }

  const repaired = ContentReviewSchema.safeParse(repairedRaw);
  if (!repaired.success) {
    throw makeError(formatIssues(repaired.error.issues));
  }

  return normalize(repaired.data);
}

/** Stamp reviewedAt server-side; drop raw junk the model may have smuggled in. */
function normalize(review: ContentReview): ContentReview {
  return {
    ...review,
    issues: review.issues.slice(0, 12),
    strengths: review.strengths.slice(0, 6),
    reviewedAt: new Date().toISOString(),
  };
}

function formatIssues(issues: { path: (string | number)[]; message: string }[]): string {
  return issues
    .slice(0, 10)
    .map((issue) => `- ${issue.path.length > 0 ? issue.path.join(".") : "output"}: ${issue.message}`)
    .join("\n");
}