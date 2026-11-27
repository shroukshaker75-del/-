import {
  makeContentAssetOutputSchema,
  makeContentFactoryOutputSchema,
  makeContentVariantsOutputSchema,
  type AssetRequestContext,
  type ContentAssetOutput,
  type ContentFactoryOutput,
  type ContentFactorySchemaContext,
  type ContentVariantsOutput,
  type ContentVariantsSchemaContext,
} from "./types";
import {
  COPYWRITER_SYSTEM_PROMPT,
  buildContentFactoryPrompt,
  buildContentPrompt,
  buildContentVariantsPrompt,
  type ContentFactoryPromptLayers,
  type ContentPromptLayers,
  type ContentVariantsPromptLayers,
} from "./prompt";

// ─── Content engine (Features 12 + 13) ───────────────────────────────────────
// Provider-agnostic (Zod only, mirroring the calendar engine): the caller
// injects a generateStructuredOutput function, usually backed by an
// LLMGateway. Single structured call — one asset ≈ a few hundred tokens, a
// 12-asset factory batch ≈ 5k tokens, both well under the 8192 cap.

/** Matches the signature of LLMGateway.generateStructuredOutput so the gateway
 *  can be passed directly (no adapter needed). */
export type ContentGenerateStructuredOutput = <T>(
  prompt: string,
  schema: unknown,
) => Promise<T>;

export class ContentError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ContentError";
  }
}

export interface RunContentAssetParams {
  /** The brief + every evidence layer, validated against the strategy. */
  layers: ContentPromptLayers;
  /** Strategy context the output is validated against (pillar names + requested type/tone). */
  schemaContext: AssetRequestContext;
  generateStructuredOutput: ContentGenerateStructuredOutput;
}

export interface ContentAssetResult {
  /** Validated, structured asset (hook/body/why/pillar/meta). */
  asset: ContentAssetOutput["asset"];
  /** Prerequisite warnings carried through to the caller. */
  warnings: string[];
}

export interface RunContentFactoryParams {
  /** The campaign brief + every evidence layer, validated against the strategy. */
  layers: ContentFactoryPromptLayers;
  /** Strategy context + the exact requested type set. */
  schemaContext: ContentFactorySchemaContext;
  generateStructuredOutput: ContentGenerateStructuredOutput;
}

export interface ContentFactoryResult {
  /** Validated, structured assets — one per requested type. */
  assets: ContentFactoryOutput["assets"];
  /** Prerequisite warnings carried through to the stored batch. */
  warnings: string[];
}

/** Generate one specialized asset. Validates + shapes the LLM output.
 *
 * A single asset is small, but drift still happens (an invented pillar, a
 * body over the length cap). Rather than failing the whole request, the
 * engine makes ONE repair attempt: the model's output is validated, and on
 * failure the exact Zod issues are fed back for a corrected retry. If the
 * repair also fails, the call fails (502 at the route) — no partial persist.
 */
export async function runContentAsset(
  params: RunContentAssetParams,
): Promise<ContentAssetResult> {
  const prompt = [
    COPYWRITER_SYSTEM_PROMPT,
    "",
    buildContentPrompt(params.layers),
  ].join("\n");

  // The refinement needs runtime strategy data (pillar names), so the output
  // schema is built per-request from the schema context.
  const outputSchema = makeContentAssetOutputSchema(params.schemaContext);

  let parsed: ReturnType<typeof outputSchema.safeParse> | null = null;
  let firstFailure: string | null = null;

  try {
    const raw = await params.generateStructuredOutput(prompt, outputSchema);
    parsed = outputSchema.safeParse(raw);
    if (parsed.success) {
      return { asset: parsed.data.asset, warnings: params.layers.warnings ?? [] };
    }
    firstFailure = formatIssues(parsed.error.issues);
  } catch (error) {
    firstFailure = error instanceof Error ? error.message : String(error);
  }

  // ─── Single repair pass: exact failure fed back ────────────────────────────
  const repairPrompt =
    `${prompt}\n\n=== YOUR PREVIOUS ATTEMPT FAILED — FIX IT ===\n` +
    `The previous attempt produced this failure:\n${firstFailure}\n\n` +
    `Return the FULL corrected asset as STRICT JSON — same keys, same rules, ` +
    `every constraint above satisfied exactly. Do not apologize or explain.`;

  let repairedRaw: unknown;
  try {
    repairedRaw = await params.generateStructuredOutput(repairPrompt, outputSchema);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // `cause` preserved so the route can still classify the real failure. The
    // repair pass is a retry by design (a transient first failure is expected
    // to succeed on the second call), so its own error is the one worth
    // keeping — a policy refusal such as a usage cap is refused identically on
    // both attempts and must not be reported as a malformed-output failure.
    throw new ContentError(`Asset generation failed: ${message}`, { cause: error });
  }

  const repaired = outputSchema.safeParse(repairedRaw);
  if (!repaired.success) {
    throw new ContentError(
      `Asset output failed validation (after repair): ${formatIssues(repaired.error.issues)}`,
    );
  }

  return {
    asset: repaired.data.asset,
    warnings: params.layers.warnings ?? [],
  };
}

/** Generate a factory batch: every requested type, exactly once each.
 *
 * Mirrors the single-asset loop with the batch schema: a missing or
 * duplicated type, an invented pillar or a length violation triggers the
 * same ONE repair attempt with the exact Zod issues fed back. A second
 * failure throws (502 at the route) — no partial persist.
 */
export async function runContentFactory(
  params: RunContentFactoryParams,
): Promise<ContentFactoryResult> {
  const prompt = [
    COPYWRITER_SYSTEM_PROMPT,
    "",
    buildContentFactoryPrompt(params.layers),
  ].join("\n");

  // The refinements need runtime strategy data (pillar names + the requested
  // type set), so the output schema is built per-request.
  const outputSchema = makeContentFactoryOutputSchema(params.schemaContext);

  let parsed: ReturnType<typeof outputSchema.safeParse> | null = null;
  let firstFailure: string | null = null;

  try {
    const raw = await params.generateStructuredOutput(prompt, outputSchema);
    parsed = outputSchema.safeParse(raw);
    if (parsed.success) {
      return { assets: parsed.data.assets, warnings: params.layers.warnings ?? [] };
    }
    firstFailure = formatIssues(parsed.error.issues);
  } catch (error) {
    firstFailure = error instanceof Error ? error.message : String(error);
  }

  // ─── Single repair pass: exact failure fed back ────────────────────────────
  const repairPrompt =
    `${prompt}\n\n=== YOUR PREVIOUS ATTEMPT FAILED — FIX IT ===\n` +
    `The previous attempt produced this failure:\n${firstFailure}\n\n` +
    `Return the FULL corrected batch as STRICT JSON — same keys, same rules, ` +
    `every constraint above satisfied exactly. Do not apologize or explain.`;

  let repairedRaw: unknown;
  try {
    repairedRaw = await params.generateStructuredOutput(repairPrompt, outputSchema);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ContentError(`Factory generation failed: ${message}`, { cause: error });
  }

  const repaired = outputSchema.safeParse(repairedRaw);
  if (!repaired.success) {
    throw new ContentError(
      `Factory output failed validation (after repair): ${formatIssues(repaired.error.issues)}`,
    );
  }

  return {
    assets: repaired.data.assets,
    warnings: params.layers.warnings ?? [],
  };
}

/** Compact one-line-per-issue Zod error list for the repair prompt. */
function formatIssues(issues: { path: (string | number)[]; message: string }[]): string {
  return issues
    .slice(0, 10)
    .map((issue) => `- ${issue.path.length > 0 ? issue.path.join(".") : "output"}: ${issue.message}`)
    .join("\n");
}

// ─── Batched variants (one call, N distinct takes) ──────────────────────────

/**
 * Providers occasionally flatten `{ variant, asset: {...} }` into
 * `{ variant, ...asset }` even when the prompt nests it. Left as-is, that
 * failed validation with "variants[i].asset Required" and silently sent every
 * batch down the three-call fallback (3× latency and input tokens). Re-wrap
 * entries that clearly carry an asset (a string `hook`) before validating;
 * genuinely malformed entries still fail and reach the repair pass.
 */
function normalizeVariantEntries(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const root = raw as Record<string, unknown>;
  if (!Array.isArray(root.variants)) return raw;

  return {
    ...root,
    variants: root.variants.map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
      const record = entry as Record<string, unknown>;
      if (record.asset && typeof record.asset === "object") return entry;
      const { variant, ...asset } = record;
      if (typeof asset.hook !== "string") return entry;
      return { variant, asset };
    }),
  };
}

export interface RunContentVariantsParams {
  /** The brief + every evidence layer, plus one hook directive per variant. */
  layers: ContentVariantsPromptLayers;
  /** Strategy context the output is validated against. */
  schemaContext: ContentVariantsSchemaContext;
  generateStructuredOutput: ContentGenerateStructuredOutput;
}

export interface ContentVariantsResult {
  /** One asset per variant, ordered by its `variant` number. */
  variants: ContentVariantsOutput["variants"];
  warnings: string[];
}

/**
 * Generate N distinct variants of ONE asset type in a SINGLE LLM call.
 *
 * Why this replaced the three-call fan-out: measured against a realistic
 * workspace, each variant prompt carried ~1.85k input tokens of which ~1.44k
 * was the identical evidence stack (brain, strategy, personas, brand book,
 * history, products). Three calls therefore spent ~4.3k tokens re-sending a
 * prefix they all shared — 78% of the batch's input budget on bytes the model
 * had already seen twice. One call spends it once.
 *
 * Quality risk is real and is handled, not waved away:
 *   - every variant is validated against the same rules a single asset is
 *     (exact type, exact tone, exact strategy pillar) plus completeness of the
 *     1..N numbering;
 *   - hooks must be pairwise distinct, so a model that emits the same asset N
 *     times fails validation and lands in the repair pass instead of reaching
 *     the user as N identical options;
 *   - one repair attempt only, and a repair failure throws ContentError, so
 *     the caller can fall back to the per-variant path instead of losing the
 *     request.
 *
 * What batching cannot fully replace is per-variant independence: the model
 * sees all the angles at once and may still converge. That is why the caller
 * keeps the three-call path as a fallback rather than deleting it.
 */
export async function runContentVariants(
  params: RunContentVariantsParams,
): Promise<ContentVariantsResult> {
  const prompt = [
    COPYWRITER_SYSTEM_PROMPT,
    "",
    buildContentVariantsPrompt(params.layers),
  ].join("\n");

  const outputSchema = makeContentVariantsOutputSchema(params.schemaContext);

  let parsed: ReturnType<typeof outputSchema.safeParse> | null = null;
  let firstFailure: string | null = null;

  try {
    const raw = await params.generateStructuredOutput(prompt, outputSchema);
    parsed = outputSchema.safeParse(normalizeVariantEntries(raw));
    if (parsed.success) {
      return {
        variants: [...parsed.data.variants].sort((a, b) => a.variant - b.variant),
        warnings: params.layers.warnings ?? [],
      };
    }
    firstFailure = formatIssues(parsed.error.issues);
  } catch (error) {
    firstFailure = error instanceof Error ? error.message : String(error);
  }

  // ─── Single repair pass: exact failure fed back ────────────────────────────
  const repairPrompt =
    `${prompt}\n\n=== YOUR PREVIOUS ATTEMPT FAILED — FIX IT ===\n` +
    `The previous attempt produced this failure:\n${firstFailure}\n\n` +
    `Return the FULL corrected batch as STRICT JSON — same keys, same rules, ` +
    `every constraint above satisfied exactly. In particular the hooks must ` +
    `be genuinely different lines, one per variant. Do not apologize or explain.`;

  let repairedRaw: unknown;
  try {
    repairedRaw = await params.generateStructuredOutput(repairPrompt, outputSchema);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ContentError(`Variant generation failed: ${message}`, { cause: error });
  }

  const repaired = outputSchema.safeParse(normalizeVariantEntries(repairedRaw));
  if (!repaired.success) {
    throw new ContentError(
      `Variant output failed validation (after repair): ${formatIssues(repaired.error.issues)}`,
    );
  }

  return {
    variants: [...repaired.data.variants].sort((a, b) => a.variant - b.variant),
    warnings: params.layers.warnings ?? [],
  };
}
