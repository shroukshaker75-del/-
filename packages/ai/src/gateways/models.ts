// Model defaults + provider selection for the LLM gateway factory.
// All values can be overridden at runtime via env vars or factory options.

export const LLM_PROVIDERS = ["openai", "anthropic", "gemini", "tokenrouter", "opencode", "nvidia", "groq", "openrouter", "pollinations"] as const;
export type LLMProviderName = (typeof LLM_PROVIDERS)[number];

export const DEFAULT_LLM_MODELS: Record<LLMProviderName, string> = {
  openai: "gpt-4o-mini",
  anthropic: "claude-sonnet-5",
  gemini: "gemini-3.8-flash",
  tokenrouter: "z-ai/glm-5.3-free",
  opencode: "big-pickle",
  nvidia: "meta/muse-glimmer-30b",
  groq: "qwen/qwen3.8-27b",
  openrouter: "liquid/lfm-2.5-2.6b:free",
  pollinations: "openai",
};

/**
 * Cost/quality tiers. Cheap extraction + formatting tasks (persona JSON,
 * interview fact parsing, branding structured output, research phase-2
 * synthesis) run on the lite tier; quality-sensitive writing (research
 * narrative, interview questions, positioning, audits) stays on the full
 * tier. Halves-or-better token cost on every downgraded call.
 */
export const LITE_LLM_MODELS: Record<LLMProviderName, string> = {
  openai: "gpt-4o-mini",
  anthropic: "claude-haiku",
  gemini: "gemini-3.5-flash-lite",
  tokenrouter: "z-ai/glm-5.3-free",
  opencode: "mimo-v2.5-free",
  nvidia: "meta/muse-glimmer-30b",
  groq: "qwen/qwen3.8-27b",
  openrouter: "liquid/lfm-2.5-2.6b:free",
  pollinations: "openai",
};

/**
 * Resolves the model for a tier: explicit override > provider-scoped lite env >
 * global `AI_LITE_MODEL` > tier default.
 *
 * The provider-scoped variable exists because `AI_LITE_MODEL` is a single
 * global name: a value set for one provider (a routed id like
 * `oc/deepseek-v4-flash-free`) is meaningless to every other provider, and
 * asking Gemini for it fails outright. `<PROVIDER>_LITE_MODEL` gives each
 * provider its own answer.
 *
 * Known footgun, left in place on purpose: the global `AI_LITE_MODEL` still
 * wins when no scoped variable is set, because silently discarding a value
 * someone deliberately exported would be worse than the confusion it causes.
 * Set `<PROVIDER>_LITE_MODEL` (or make `AI_LITE_MODEL` match the active
 * provider) when more than one provider is configured.
 */
export function resolveTierModel(
  provider: LLMProviderName,
  tier: "full" | "lite",
  model?: string,
): string {
  if (tier === "lite") {
    const scoped = process.env[`${provider.toUpperCase()}_LITE_MODEL`]?.trim();
    const lite = model?.trim() || scoped || process.env.AI_LITE_MODEL?.trim() || LITE_LLM_MODELS[provider];
    return lite;
  }
  return resolveModel(provider, model);
}

/**
 * Returns the currently configured provider name from `AI_PROVIDER`.
 * Unknown/empty values fall back to `openai`.
 */
export function getConfiguredProvider(): LLMProviderName {
  const raw = process.env.AI_PROVIDER?.trim().toLowerCase();
  if (raw === "anthropic") return "anthropic";
  if (raw === "gemini") return "gemini";
  if (raw === "tokenrouter") return "tokenrouter";
  if (raw === "opencode") return "opencode";
  if (raw === "nvidia") return "nvidia";
  if (raw === "groq") return "groq";
  if (raw === "openrouter") return "openrouter";
  if (raw === "pollinations") return "pollinations";
  return "openai";
}

/**
 * Resolves the model id for a provider:
 *   1. explicit `model` option
 *   2. `AI_MODEL` env var
 *   3. provider-specific env var (OPENAI_MODEL / ANTHROPIC_MODEL / GEMINI_MODEL)
 *   4. provider default
 */
export function resolveModel(
  provider: LLMProviderName,
  model?: string,
): string {
  const providerEnvKey = `${provider.toUpperCase()}_MODEL`;
  const configured =
    model?.trim() ||
    process.env.AI_MODEL?.trim() ||
    process.env[providerEnvKey]?.trim();
  return configured || DEFAULT_LLM_MODELS[provider];
}

/**
 * True when the configured provider has an API key available.
 * Used by UIs/routes to show a graceful fallback instead of crashing.
 */
export function hasLLMProviderConfigured(provider?: LLMProviderName): boolean {
  const resolved = provider ?? getConfiguredProvider();
  if (resolved === "anthropic") {
    return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  }
  if (resolved === "gemini") {
    return Boolean(process.env.GEMINI_API_KEY?.trim());
  }
  if (resolved === "tokenrouter") {
    return Boolean(process.env.TOKENROUTER_API_KEY?.trim());
  }
  if (resolved === "opencode") {
    return Boolean(process.env.OPENCODE_API_KEY?.trim());
  }
  if (resolved === "nvidia") {
    return Boolean(process.env.NVIDIA_API_KEY?.trim());
  }
  if (resolved === "groq") {
    return Boolean(process.env.GROQ_API_KEY?.trim());
  }
  if (resolved === "openrouter") {
    return Boolean(process.env.OPENROUTER_API_KEY?.trim());
  }
  // Pollinations text tier is keyless by design (anonymous free pool), so it
  // is always available as a last-resort fallback. A POLLINATIONS_API_KEY
  // only raises rate limits, it never gates access.
  if (resolved === "pollinations") {
    return true;
  }
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}