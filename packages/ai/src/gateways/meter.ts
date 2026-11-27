import type { GenerativeModel } from "@google/generative-ai";
import { GeminiGateway } from "./gemini";
import { resolveTierModel, type LLMProviderName } from "./models";
import { isQuotaError } from "./tokenrouter";
import type { AiCallRecord, AiUsageSink, LLMGateway, LLMOptions, LLMResponse, StructuredOutputOptions } from "./types";

// ─── Metered gateway wrapper ─────────────────────────────────────────────────
// Wraps any meter-compatible gateway (Gemini or TokenRouter) and records every
// call (tokens, duration, model, grounding, success) into the injected usage
// sink. Wrap once per feature (e.g. `meterGemini(gateway, sink,
// { feature: "research/market" })`) and the entire code path below it is
// metered automatically. Attach fallbacks via `withFallback(...)` (call once
// per provider, in priority order) to retry provider-busy calls down the
// chain (e.g. DeepSeek-router → OpenCode → Gemini) until one answers.

/** Structural surface the meter needs (implemented by GeminiGateway + TokenRouterGateway). */
export interface MeterableGateway extends LLMGateway {
  setLiteModel(): void;
  resetModel(): void;
  getCurrentModel(): string;
  lastStructuredUsage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  /** Stop reason of the last structured call — `MAX_TOKENS`/`SAFETY`/etc. */
  lastStructuredFinishReason?: string;
  generateTextWithSearch?(prompt: string, options?: LLMOptions): Promise<LLMResponse>;
}

export interface MeterOptions {
  /** Feature tag, e.g. "research/market", "personas", "interview". */
  feature: string;
  /** Step tag within the feature, e.g. "phase1-narrative", "parse-answer". */
  step?: string;
  /**
   * Default output cap for every structured call this wrapper makes, applied
   * only when the caller passes no `maxTokens` of its own. Keeps the cap a
   * property of the *feature* (how big its output legitimately is) instead of
   * one global number that is wrong at both ends: too small for a 30-entry
   * calendar, wastefully loose for a one-field extraction. An output that hits
   * the cap comes back as unterminated JSON, so a cap that is too small is not
   * a cost saving — it is a failed call that already paid for the prompt.
   */
  defaultMaxTokens?: number;
}

/**
 * True when a call failed for a PROVIDER reason, so the next provider in the
 * failover chain should be tried.
 *
 * Deliberately broad. Measured across this app's providers, a single request
 * fails in several ways that are all "this provider cannot serve this call,
 * try another" rather than "this app is buggy":
 *   - 403 "free tier can only be used from within OpenCode" (opencode direct)
 *   - 402 "Insufficient account funds" (opencode paid models)
 *   - 403 "cannot use part of your gift balance ... 0.000000" (TokenRouter)
 *   - 404 / "No available channel for model X" (retired or unrouted model ids)
 *   - 404 with an empty body (hosted providers that 404 without a message —
 *   measured live as "404 status code (no body)" on a strategy call; the old
 *   `40[1239]` class matched 401/402/403/409 but silently excluded 404, so a
 *   lone 404 ended the whole request with no failover; the new `40[1-49]`
 *   keeps the deliberate 400 exclusion while letting 404 walk)
 *   - 429 / 502 / 503 / quota / capacity / high demand
 * Any of these means the NEXT provider may still work, so each one advances
 * the chain. A provider is tried at most once per call, so the walk always
 * terminates — "keep trying providers" must not become "retry forever".
 *
 * A 400 is excluded: that is a malformed request, and re-sending an identical
 * bad request to every provider just multiplies latency and cost.
 */
function isBusyForFailover(error: unknown): boolean {
  if (isQuotaError(error)) return true;
  const message = error instanceof Error ? error.message : String(error ?? "");
  return (
    // 400 stays out on purpose: a malformed request fails identically on
    // every provider, so walking the chain only multiplies latency and cost.
    // 404 is IN on purpose (bare "404 status code (no body)" from hosted
    // providers): one provider's dead lane says nothing about the next one.
    /\b40[1-49]\b|\b50[0-9]\b/.test(message) ||
    /UnknownError|No available channel|Bad Gateway|Service Unavailable/i.test(
      message,
    ) ||
    /(insufficient (account )?(funds|balance|credit)|gift balance|quota|rate.?limit|overloaded|capacity|high demand|temporarily unavailable|not_found|invalid model|unsupported model|only be used from within)/i.test(
      message,
    )
  );
}

/**
 * Stop reasons that mean "the provider ran out of output budget mid-answer"
 * (OpenAI `length`, Gemini/Anthropic `MAX_TOKENS`). Unlike a schema mismatch,
 * which may be an app bug that repeats everywhere, a truncation is
 * provider-side: the next provider (with its own budget and thinking cost)
 * may well answer in full. Structured calls that end this way walk the
 * failover chain even when the error text itself is not provider-busy —
 * measured live as reasoning models burning the whole budget thinking and
 * returning cut-off JSON (`finishReason: length`).
 */
const TRUNCATED_FINISH_REASONS = new Set(["LENGTH", "MAX_TOKENS"]);

function finishWasTruncated(reason: string | undefined | null): boolean {
  return reason !== undefined && reason !== null && TRUNCATED_FINISH_REASONS.has(reason.toUpperCase());
}

export class MeteredGateway implements LLMGateway {
  private readonly inner: MeterableGateway;
  private readonly sink: AiUsageSink;
  private readonly options: MeterOptions;
  private readonly fallbacks: MeterableGateway[] = [];
  /**
   * Tier currently applied to every gateway in the chain, so a fallback added
   * *after* `useLite()` lands on the same tier as the primary instead of
   * silently reverting to the full model.
   */
  private tier: "full" | "lite" = "full";

  constructor(inner: MeterableGateway, sink: AiUsageSink, options: MeterOptions) {
    this.inner = inner;
    this.sink = sink;
    this.options = options;
  }

  /**
   * Append a fallback provider to the failover chain (call once per
   * provider, in priority order). Provider-busy failures walk the chain
   * until one answers; every attempt is metered under a `-fallback` step
   * suffix. Applies to every call made through this wrapper, so routes
   * need no changes. Metering records the model that actually served
   * the call.
   */
  withFallback(fallback: MeterableGateway): this {
    this.fallbacks.push(fallback);
    // A caller that does `withFallback(...)` then `useLite()` gets the right
    // model everywhere. That ordering is not guaranteed by every call site, so
    // the tier is re-applied on insert rather than assumed.
    this.applyTier(fallback);
    return this;
  }

  /** Switch the whole chain to the lite tier (cheap extraction tasks). */
  useLite(): this {
    this.tier = "lite";
    this.applyTierToAll();
    return this;
  }

  /** Restore the full tier model across the whole chain. */
  useFull(): this {
    this.tier = "full";
    this.applyTierToAll();
    return this;
  }

  /** Apply the active tier to the primary and every fallback already attached. */
  private applyTierToAll(): void {
    this.applyTier(this.inner);
    for (const fallback of this.fallbacks) this.applyTier(fallback);
  }

  /**
   * Point one gateway at the active tier.
   *
   * Why this is not simply `gateway.setLiteModel()` on the primary: the tier
   * switch used to touch `this.inner` alone, so every fallback kept its default
   * model. A route marked `lite: true` — personas, autofill, interview parsing —
   * therefore started cheap and then, on failover, ran the *most expensive*
   * model configured. With `OPENCODE_MODEL=big-pickle`, a paid model, the chain
   * answered 402 "Insufficient account funds" on work explicitly classified as
   * cheap; and because the meter's contract is to rethrow the LAST fallback's
   * error, that 402 is the one the user saw. The free NVIDIA tier was never the
   * problem — the escalation away from it was.
   *
   * Failures are swallowed on purpose: a provider that cannot switch tiers
   * should still be tried on its default model rather than dropped from the
   * chain entirely.
   */
  private applyTier(gateway: MeterableGateway): void {
    try {
      if (this.tier === "lite") gateway.setLiteModel();
      else gateway.resetModel();
    } catch {
      // Keep the provider in the chain on its default model.
    }
  }

  async generateText(prompt: string, options?: LLMOptions): Promise<LLMResponse> {
    return this.measure(
      () => this.inner.generateText(prompt, options),
      (gw) => gw.generateText(prompt, options),
      false,
    );
  }

  async generateTextWithSearch(
    prompt: string,
    options?: LLMOptions,
  ): Promise<LLMResponse> {
    const primary = this.inner.generateTextWithSearch
      ? () => this.inner.generateTextWithSearch!(prompt, options)
      : () => this.inner.generateText(prompt, options);
    // Fallback providers have no search grounding: retry as plain text.
    return this.measure(primary, (gw) => gw.generateText(prompt, options), true);
  }

  async generateStructuredOutput<T>(prompt: string, schema: unknown, options?: StructuredOutputOptions): Promise<T> {
    const started = Date.now();
    // Feature-level cap applies unless the call site declares its own.
    const effective: StructuredOutputOptions | undefined =
      options?.maxTokens !== undefined
        ? options
        : this.options.defaultMaxTokens !== undefined
          ? { ...options, maxTokens: this.options.defaultMaxTokens }
          : options;
    try {
      const value = await this.inner.generateStructuredOutput<T>(prompt, schema, effective);
      // The gateway exposes the last structured call's usage for metering.
      const usage = this.inner.lastStructuredUsage;
      this.sink.record({
        feature: this.options.feature,
        step: this.options.step,
        model: this.inner.getCurrentModel(),
        grounded: false,
        cached: false,
        promptTokens: usage?.promptTokens ?? 0,
        completionTokens: usage?.completionTokens ?? 0,
        totalTokens: usage?.totalTokens ?? 0,
        finishReason: this.inner.lastStructuredFinishReason,
        durationMs: Date.now() - started,
        success: true,
      });
      return value;
    } catch (error) {
      // Record the primary's failure BEFORE walking the chain. A provider that
      // fails over still spent real tokens and real latency; skipping that
      // record made `AiUsage` undercount cost and hide which provider was
      // actually failing in production.
      const usage = this.inner.lastStructuredUsage;
      this.sink.record({
        feature: this.options.feature,
        step: this.options.step,
        model: this.inner.getCurrentModel(),
        grounded: false,
        cached: false,
        promptTokens: usage?.promptTokens ?? 0,
        completionTokens: 0,
        totalTokens: usage?.promptTokens ?? 0,
        finishReason: this.inner.lastStructuredFinishReason,
        durationMs: Date.now() - started,
        success: false,
      });
      if (
        this.fallbacks.length > 0 &&
        (isBusyForFailover(error) || finishWasTruncated(this.inner.lastStructuredFinishReason))
      ) {
        return this.generateStructuredOutputViaFallbacks<T>(prompt, schema, started, effective);
      }
      throw error;
    }
  }

  /**
   * Walk the failover chain for a provider-busy (or truncated) structured
   * call: first provider to answer wins. Non-busy, non-truncated fallback
   * errors stop the walk (they would repeat on every provider); when every
   * provider is busy the last error is rethrown.
   */
  private async generateStructuredOutputViaFallbacks<T>(
    prompt: string,
    schema: unknown,
    started: number,
    options?: StructuredOutputOptions,
  ): Promise<T> {
    let lastError: unknown = null;
    for (let i = 0; i < this.fallbacks.length; i++) {
      const fallback = this.fallbacks[i];
      try {
        const value = await fallback.generateStructuredOutput<T>(prompt, schema, options);
        const usage = fallback.lastStructuredUsage;
        this.sink.record({
          feature: this.options.feature,
          step: this.fallbackStep(i),
          model: fallback.getCurrentModel(),
          grounded: false,
          cached: false,
          promptTokens: usage?.promptTokens ?? 0,
          completionTokens: usage?.completionTokens ?? 0,
          totalTokens: usage?.totalTokens ?? 0,
          finishReason: fallback.lastStructuredFinishReason,
          durationMs: Date.now() - started,
          success: true,
        });
        return value;
      } catch (error) {
        lastError = error;
        const usage = fallback.lastStructuredUsage;
        this.sink.record({
          feature: this.options.feature,
          step: this.fallbackStep(i),
          model: fallback.getCurrentModel(),
          grounded: false,
          cached: false,
          promptTokens: usage?.promptTokens ?? 0,
          completionTokens: 0,
          totalTokens: usage?.promptTokens ?? 0,
          finishReason: fallback.lastStructuredFinishReason,
          durationMs: Date.now() - started,
          success: false,
        });
        if (!isBusyForFailover(error) && !finishWasTruncated(fallback.lastStructuredFinishReason)) break;
      }
    }
    throw lastError;
  }

  private async measure(
    fn: () => Promise<LLMResponse>,
    fallbackFn: (gw: MeterableGateway) => Promise<LLMResponse>,
    grounded: boolean,
  ): Promise<LLMResponse> {
    const started = Date.now();
    try {
      const response = await fn();
      this.emit(response, started, true, grounded);
      return response;
    } catch (error) {
      // Record before walking the chain, for the same reason as the structured
      // path: a failed primary that then fails over still cost tokens.
      this.emit({ text: "" }, started, false, grounded);
      if (this.fallbacks.length > 0 && isBusyForFailover(error)) {
        return this.measureViaFallbacks(fallbackFn, grounded, started);
      }
      throw error;
    }
  }

  /** Walk the failover chain for a provider-busy text call (see structured path). */
  private async measureViaFallbacks(
    fallbackFn: (gw: MeterableGateway) => Promise<LLMResponse>,
    grounded: boolean,
    started: number,
  ): Promise<LLMResponse> {
    let lastError: unknown = null;
    for (let i = 0; i < this.fallbacks.length; i++) {
      try {
        const response = await fallbackFn(this.fallbacks[i]);
        this.emit(
          { ...response, model: response.model ?? this.fallbacks[i].getCurrentModel() },
          started,
          true,
          false,
          i,
        );
        return response;
      } catch (error) {
        lastError = error;
        // Tag the record with the FALLBACK's model. `emit` falls back to the
        // primary's model when the response has none, so omitting this logged
        // every failed fallback under the primary's name - e.g. a dead
        // TokenRouter attempt recorded as `gemini`, making per-provider cost
        // and failure attribution impossible.
        this.emit(
          { text: "", model: this.fallbacks[i].getCurrentModel() },
          started,
          false,
          grounded,
          i,
        );
        if (!isBusyForFailover(error)) break;
      }
    }
    throw lastError;
  }

  /** Step tag for a fallback attempt: `-fallback`, `-fallback-2`, … */
  private fallbackStep(index: number): string {
    const base = this.options.step ?? "generate";
    return index === 0 ? `${base}-fallback` : `${base}-fallback-${index + 1}`;
  }

  private emit(
    response: Partial<LLMResponse>,
    started: number,
    success: boolean,
    grounded = false,
    fallbackIndex?: number,
  ): void {
    // Fire-and-forget: metering must never break the generation itself.
    try {
      this.sink.record({
        feature: this.options.feature,
        step:
          fallbackIndex === undefined
            ? this.options.step
            : this.fallbackStep(fallbackIndex),
        model: response.model ?? this.inner.getCurrentModel(),
        grounded,
        cached: response.cached ?? false,
        promptTokens: response.usage?.promptTokens ?? 0,
        completionTokens: response.usage?.completionTokens ?? 0,
        totalTokens: response.usage?.totalTokens ?? 0,
        finishReason: response.finishReason,
        durationMs: Date.now() - started,
        success,
      });
    } catch {
      // Metering failures are swallowed by design.
    }
  }
}

/** Convenience: wrap a gateway with metering. */
export function meterGemini(
  inner: MeterableGateway,
  sink: AiUsageSink,
  options: MeterOptions,
): MeteredGateway {
  return new MeteredGateway(inner, sink, options);
}

/** Re-exported so callers don't need to import models.ts separately. */
export { resolveTierModel };
export type { LLMProviderName };
