import { NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { describeError, toErrorBody } from "@/lib/error-guidance";
import { isProviderBusyError } from "@/lib/provider-busy";
import { isCopyFeature, applyBrandVoiceToPrompt, getWorkspaceBrandVoice } from "@/lib/brand-voice";
import {
  assertWithinSpendCaps,
  isSpendCapError,
  SpendCapExceededError,
} from "@/lib/spend-guard";
import {
  getConfiguredProvider,
  getLLMGateway,
  hasLLMProviderConfigured,
  meterGemini,
  type AiUsageSink,
  type LLMOptions,
  type LLMProviderName,
  type LLMResponse,
  type MeterableGateway,
  type MeteredGateway,
  type StructuredOutputOptions,
} from "@ai-marketing-os/ai";
import { creditCostForFeature } from "@ai-marketing-os/domain";
import { getCreditBalance, refundCredits, reserveCredits } from "@/lib/credits";

// ─── Server-side AI gateway helpers ───────────────────────────────────────────
// Every route that talks to the LLM goes through here so metering (AiUsage
// table) is automatic and the lite tier is one call away. The provider is the
// one selected via `AI_PROVIDER` (gemini, opencode, openai, anthropic,
// tokenrouter, groq, openrouter), so switching providers needs no route changes.
//
// Failover chain: provider-busy failures (quota, capacity, 502/503, gateway
// UnknownErrors) automatically walk every other configured provider in
// priority order until one answers — a saturated key degrades instead of
// failing the request. Order is `AI_FALLBACK_CHAIN` (comma-separated) or the
// default below; providers without a key are skipped silently.

/** Prisma-backed usage sink factory: appends one AiUsage row per recorded call. */
function createPrismaSink(organizationId: string, creditCost = 0): AiUsageSink {
  return {
    record(entry) {
      // Fire-and-forget: never await, never throw into the request path.
      void (async () => {
        try {
          const row = await prisma.aiUsage.create({
            data: {
              organizationId,
              feature: entry.feature,
              step: entry.step ?? null,
              model: entry.model,
              grounded: entry.grounded,
              cached: entry.cached,
              promptTokens: entry.promptTokens,
              completionTokens: entry.completionTokens,
              totalTokens: entry.totalTokens,
              durationMs: entry.durationMs,
              success: entry.success,
              finishReason: entry.finishReason ?? null,
              // Successful calls keep their reserved credits; failures are
              // refunded so the row shows 0 charged.
              credits: entry.success ? creditCost : 0,
            },
            select: { id: true },
          });
          void linkLedgerEntry(organizationId, entry, row.id, entry.success ? creditCost : 0);
        } catch {
          // Metering failures are swallowed by design.
        }
      })();
    },
  };
}

/** Attach the wallet ledger spend to its AiUsage row (best-effort). */
async function linkLedgerEntry(
  organizationId: string,
  entry: { feature: string; step?: string },
  usageId: string,
  cost: number,
): Promise<void> {
  if (cost <= 0) return;
  try {
    const ledger = await prisma.aiCreditLedger.findFirst({
      where: { organizationId, reason: "usage", feature: entry.feature, referenceId: null },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    if (ledger) {
      await prisma.aiCreditLedger.update({
        where: { id: ledger.id },
        data: { referenceId: usageId },
      }).catch(() => {});
    }
  } catch {
    // Receipt linking is cosmetic — never fail the request for it.
  }
}

export interface GetMeteredGatewayOptions {
  organizationId: string;
  /** Feature tag for the AiUsage rows, e.g. "research/market". */
  feature: string;
  /** Step tag within the feature, e.g. "phase2-synthesis". */
  step?: string;
  /** Start on the cheap lite tier (extraction/formatting tasks). */
  lite?: boolean;
  /**
   * Whether the workspace brand voice (Settings → Brand Voice persona + units)
   * is prepended to text prompts. Defaults to auto: on for customer-facing
   * copy features (content, campaigns, ads/creative, branding, landing pages,
   * reels/video, inbox replies), off for research/extraction/analyst features.
   * Structured output never gets voice — it would pollute strict schemas.
   */
  brandVoice?: boolean;
  /**
   * Default output cap for this feature's structured calls (call sites may
   * still override). Set it where the feature's output is genuinely large —
   * a 30-entry content calendar needs ~6k tokens and silently truncating at
   * the gateway default costs a whole failed call. Leave unset for small
   * extractions, where the gateway default is already generous.
   */
  maxTokens?: number;
}

/**
 * What a route actually gets back from `getMeteredGateway`.
 *
 * Deliberately narrower than `MeteredGateway`: the tier/fallback mutators are
 * omitted because the gateway builds its own chain and applies `lite` before
 * handing it over, so exposing them would only invite a call site to re-wire
 * failover. `generateTextWithSearch` is non-optional here because every
 * metered gateway implements it (providers without search grounding fall back
 * to plain text inside the meter) — a route that feature-detects on it today
 * can just call it.
 */
export interface SpendGuardedGateway {
  generateText(prompt: string, options?: LLMOptions): Promise<LLMResponse>;
  generateTextWithSearch(prompt: string, options?: LLMOptions): Promise<LLMResponse>;
  generateStructuredOutput<T>(
    prompt: string,
    schema: unknown,
    options?: StructuredOutputOptions,
  ): Promise<T>;
}

/**
 * Returns a metered LLM gateway for one request path: every call it makes is
 * recorded in AiUsage with the feature/step tags, and `lite: true` switches
 * to the cheap model tier for extraction-style work. Uses the provider
 * selected via `AI_PROVIDER`, so the whole app follows one switch.
 *
 * When `TOKENROUTER_API_KEY` is configured, quota-blocked calls are retried
 * on TokenRouter (GLM) automatically.
 */
/**
 * Ordered fallback providers for the current request.
 *
 * `AI_FALLBACK_CHAIN` is treated as a PRIORITY PREFIX, not a replacement. It
 * used to replace the default order outright, so setting it to a single name
 * (`AI_FALLBACK_CHAIN="gemini"`) shrank the chain to exactly one provider —
 * and when that one provider was down the whole request failed with no second
 * attempt anywhere. A chain that a single env var can collapse to length 1
 * defeats the point of having one, so the remaining configured providers are
 * always appended after the explicit prefix.
 *
 * Order below the prefix puts `gemini` first because it is the only provider
 * with working credentials AND a direct (non-agent) path, then `tokenrouter`,
 * then `nvidia` (free hosted cloud, key in env), then the opencode agent,
 * which always answers but pays a large fixed system-prompt cost per call.
 * `pollinations` is always last: it is keyless and always configured, so it
 * is the floor that keeps form helpers working when every keyed provider is
 * quota-blocked — but it must never shadow a working keyed provider.
 */
const DEFAULT_FALLBACK_ORDER: LLMProviderName[] = [
  "gemini",
  "tokenrouter",
  "groq",
  "openrouter",
  "nvidia",
  "opencode",
  "openai",
  "anthropic",
  "pollinations",
];

const KNOWN_PROVIDERS: LLMProviderName[] = [
  "openai",
  "anthropic",
  "gemini",
  "tokenrouter",
  "opencode",
  "nvidia",
  "groq",
  "openrouter",
  "pollinations",
];

/**
 * Ordered fallback providers for the current request: the `AI_FALLBACK_CHAIN`
 * prefix first, then every other provider that has a usable key — minus the
 * primary, minus providers with no key, with no repeats.
 */
export function resolveFallbackChain(primary: LLMProviderName): LLMProviderName[] {
  const override = process.env.AI_FALLBACK_CHAIN?.split(",")
    .map((name) => name.trim().toLowerCase())
    .filter((name): name is LLMProviderName =>
      (KNOWN_PROVIDERS as string[]).includes(name),
    );
  const candidates =
    override && override.length > 0
      ? [...override, ...DEFAULT_FALLBACK_ORDER]
      : DEFAULT_FALLBACK_ORDER;
  const seen = new Set<LLMProviderName>([primary]);
  const chain: LLMProviderName[] = [];
  for (const provider of candidates) {
    if (seen.has(provider)) continue;
    seen.add(provider);
    if (!hasLLMProviderConfigured(provider)) continue;
    chain.push(provider);
  }
  return chain;
}

export function getMeteredGateway(
  options: GetMeteredGatewayOptions,
): SpendGuardedGateway {
  if (!hasLLMProviderConfigured()) {
    throw new Error("LLM_NOT_CONFIGURED");
  }
  const primary = getConfiguredProvider();
  const base = getLLMGateway() as MeterableGateway;
  const creditCost = creditCostForFeature(options.feature, options.step);
  const metered = meterGemini(base, createPrismaSink(options.organizationId, creditCost), {
    feature: options.feature,
    step: options.step,
    defaultMaxTokens: options.maxTokens,
  });
  for (const provider of resolveFallbackChain(primary)) {
    try {
      metered.withFallback(getLLMGateway({ provider }) as MeterableGateway);
    } catch {
      // No fallback when the key is unusable — remaining chain still works.
    }
  }
  if (options.lite) metered.useLite();
  const voiceEnabled = options.brandVoice ?? isCopyFeature(options.feature);
  return guardSpend(metered, {
    organizationId: options.organizationId,
    feature: options.feature,
    step: options.step,
    brandVoiceOrgId: voiceEnabled ? options.organizationId : null,
  });
}

// ─── Spend-cap enforcement ───────────────────────────────────────────────────
// The only surface every web LLM call must pass through, so it is the only
// place a cap can be enforced without a client being able to route around it.
// The guard adds one awaited call per generation, and after the first one in a
// 30-second window that is a Map lookup — not a query (see ./spend-guard).
//
// Two layers, deliberately separate:
//   • env token caps (./spend-guard) — operator safety brake, off unless set.
//   • credit wallet (@/lib/credits) — per-plan AI budget. Reserve upfront,
//     refund on failure, so a provider outage never charges the customer.
//
// A no-op unless `AI_DAILY_TOKEN_CAP` / `AI_MONTHLY_TOKEN_CAP` is set, so
// wiring it in cannot change behaviour for an environment that never
// configured a cap.

/** Raised when the wallet cannot cover a generation. Maps to HTTP 402. */
export class InsufficientCreditsError extends Error {
  constructor(
    readonly cost: number,
    readonly balance: number,
  ) {
    super(
      `Not enough AI credits (${balance.toLocaleString()} left, ${cost.toLocaleString()} needed). Top up or upgrade for more.`,
    );
    this.name = "InsufficientCreditsError";
  }
}

export function isInsufficientCreditsError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 3 && current != null; depth++) {
    if (current instanceof InsufficientCreditsError) return true;
    if (typeof current !== "object") return false;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

function guardSpend(
  gateway: MeteredGateway,
  ctx: { organizationId: string; feature: string; step?: string; brandVoiceOrgId: string | null },
): SpendGuardedGateway {
  const run = async <T>(invoke: () => Promise<T>): Promise<T> => {
    await assertWithinSpendCaps(ctx.organizationId);
    const reservation = await reserveCredits(ctx.organizationId, ctx.feature, ctx.step);
    if (!reservation) {
      const { balance } = await getCreditBalance(ctx.organizationId);
      throw new InsufficientCreditsError(creditCostForFeature(ctx.feature, ctx.step), balance);
    }
    try {
      const result = await invoke();
      if (reservation.ledgerId) {
        // Receipt link happens in the sink; nothing more to charge.
      }
      return result;
    } catch (error) {
      // Provider/validation failure: refund, then let the normal error mapping
      // (provider-busy 503 etc.) describe what actually went wrong.
      await refundCredits(ctx.organizationId, reservation, ctx.feature);
      throw error;
    }
  };
  return {
    generateText: async (prompt, opts) => {
      const voiced = await withBrandVoice(prompt, ctx.brandVoiceOrgId);
      return run(() => gateway.generateText(voiced, opts));
    },
    generateTextWithSearch: async (prompt, opts) => {
      const voiced = await withBrandVoice(prompt, ctx.brandVoiceOrgId);
      return run(() => gateway.generateTextWithSearch(voiced, opts));
    },
    generateStructuredOutput: async <T>(prompt: string, schema: unknown, opts?: StructuredOutputOptions) => {
      const voiced = await withBrandVoice(prompt, ctx.brandVoiceOrgId);
      return run(() => gateway.generateStructuredOutput<T>(voiced, schema, opts));
    },
  };
}

/**
 * Prepends the workspace brand voice directive when enabled. Fail-soft by
 * design: an unreadable preference yields the prompt unchanged, never an
 * error — voice must not break generation.
 */
async function withBrandVoice(prompt: string, organizationId: string | null): Promise<string> {
  if (!organizationId) return prompt;
  try {
    return applyBrandVoiceToPrompt(prompt, await getWorkspaceBrandVoice(organizationId));
  } catch {
    return prompt;
  }
}

// ─── Provider-busy error mapping ─────────────────────────────────────────────
// Upstream LLM failures (quota / capacity / rate-limit / gateway 502-504) are
// transient infrastructure states, not app bugs. Routes that catch generation
// errors should map them through here so the UI shows "AI is busy — retry"
// instead of a raw provider dump, and so clients can key retries off
// `retryable: true` + HTTP 503.
//
// The classifier itself lives in `./provider-busy` — dependency-free, so the
// "is this retryable?" decision is unit-tested rather than eyeballed. Re-exported
// here because every call site already imports it from the gateway.

export { isProviderBusyError } from "@/lib/provider-busy";

/**
 * 429 for a spend-cap refusal, or `null` when the error is anything else.
 *
 * Split out from `toProviderErrorResponse` because four routes (/ask,
 * /personas, /interview, /content/batch) hand-roll their own error shapes
 * instead of using the shared mapper. They each need one line — return
 * `toSpendCapResponse(error)` from their catch — otherwise an operator who
 * configures a cap sees those endpoints report a policy refusal as a generic
 * 500 "the AI failed", which is exactly the misreading a guardrail is supposed
 * to prevent.
 */
export function toSpendCapResponse(error: unknown): NextResponse | null {
  if (!isSpendCapError(error)) return null;
  const cap = error instanceof SpendCapExceededError
    ? error
    : findCapError(error);
  if (!cap) return null;
  return NextResponse.json(
    {
      ...toErrorBody(
        describeError("SPEND_CAP_EXCEEDED", cap.message, {
          status: 429,
          // Absent from the body (toErrorBody only emits `retryable` when
          // true) - the limit resets on its own schedule, so an immediate
          // retry cannot help and would spend the budget the cap protects.
          retryable: false,
          guidance:
            `This workspace is at its ${cap.scope} AI token limit ` +
            `(${cap.used.toLocaleString()} of ${cap.cap.toLocaleString()} tokens used). ` +
            "Generation resumes automatically when the limit resets - raise or remove the " +
            "cap in the AI_DAILY_TOKEN_CAP / AI_MONTHLY_TOKEN_CAP environment variables.",
        }),
      ),
      scope: cap.scope,
      cap: cap.cap,
      used: cap.used,
    },
    { status: 429 },
  );
}

/**
 * 402 for an empty credit wallet, or `null` when the error is anything else.
 */
export function toCreditExhaustedResponse(error: unknown): NextResponse | null {
  if (!isInsufficientCreditsError(error)) return null;
  const exhausted =
    error instanceof InsufficientCreditsError
      ? error
      : findCreditsError(error);
  if (!exhausted) return null;
  return NextResponse.json(
    {
      ...toErrorBody(
        describeError("INSUFFICIENT_CREDITS", exhausted.message, {
          status: 402,
          retryable: false,
          guidance:
            "Top up credits or upgrade your plan, then retry. Failed generations are refunded automatically.",
          action: { label: "View plans", href: "/settings/plans" },
        }),
      ),
      cost: exhausted.cost,
      balance: exhausted.balance,
    },
    { status: 402 },
  );
}

/** The refusal itself, when it is wrapped one or more `cause` links deep. */
function findCreditsError(error: unknown): InsufficientCreditsError | null {
  let current: unknown = error;
  for (let depth = 0; depth < 3 && current != null; depth++) {
    if (current instanceof InsufficientCreditsError) return current;
    if (typeof current !== "object") return null;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

/** The cap refusal itself, when it is wrapped one or more `cause` links deep. */
function findCapError(error: unknown): SpendCapExceededError | null {
  let current: unknown = error;
  for (let depth = 0; depth < 3 && current != null; depth++) {
    if (current instanceof SpendCapExceededError) return current;
    if (typeof current !== "object") return null;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

export interface ProviderErrorResponseOptions {
  /** Stable machine code the UI already switches on (e.g. "FACTORY_FAILED"). */
  code: string;
  /** Message used when the thrown error has no message of its own. */
  fallbackMessage: string;
  /**
   * Human message for the user, when the raw provider text is not one.
   *
   * A provider that fails schema validation throws a Zod dump — a page of
   * `expected string, received number` — and passing that through as the
   * `message` is what put a JSON error report in front of the user as their
   * only explanation. Pass a sentence here and the raw text still reaches
   * `detail` for the logs.
   */
  message?: string;
  /** Overrides the registry guidance for this code. */
  guidance?: string;
}

/**
 * Maps a caught generation error to a JSON error response: transient
 * provider-busy failures become HTTP 503 with a friendly retry message
 * (`retryable: true`, raw text preserved in `detail` for logs); everything
 * else keeps the previous HTTP 502 shape untouched. Both carry the shared
 * guidance contract so every route's error tells the user what to do next.
 */
export function toProviderErrorResponse(
  error: unknown,
  options: ProviderErrorResponseOptions,
): NextResponse {
  // Checked BEFORE the provider-busy classifier: a cap is a policy refusal, not
  // a provider fault, and a busy-provider 503 would invite exactly the retry
  // storm the cap exists to stop.
  const spend = toSpendCapResponse(error);
  if (spend) return spend;
  // Empty wallet is also a policy refusal, not a provider fault — 402 with a
  // top-up path, never a "retry" that is guaranteed to be refused again.
  const credits = toCreditExhaustedResponse(error);
  if (credits) return credits;
  const raw =
    error instanceof Error && error.message
      ? error.message
      : options.fallbackMessage;
  if (isProviderBusyError(raw)) {
    return NextResponse.json(
      {
        ...toErrorBody(
          describeError("PROVIDER_BUSY", "The AI service is busy right now.", {
            status: 503,
            retryable: true,
          }),
        ),
        detail: raw,
      },
      { status: 503 },
    );
  }
  return NextResponse.json(
    {
      ...toErrorBody(
        describeError(options.code, options.message ?? raw, {
          status: 502,
          retryable: true,
          ...(options.guidance ? { guidance: options.guidance } : {}),
        }),
      ),
      detail: raw,
    },
    { status: 502 },
  );
}
