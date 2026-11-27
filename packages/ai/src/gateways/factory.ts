import { AnthropicGateway } from "./anthropic";
import { GeminiGateway } from "./gemini";
import { GroqGateway } from "./groq";
import {
  getConfiguredProvider,
  hasLLMProviderConfigured,
  resolveModel,
  type LLMProviderName,
} from "./models";
import { NvidiaGateway } from "./nvidia";
import { OpenCodeGateway } from "./opencode";
import { OpenAIGateway } from "./openai";
import { OpenRouterGateway } from "./openrouter";
import { PollinationsTextGateway } from "./pollinations-text";
import { TokenRouterGateway } from "./tokenrouter";
import type { LLMGateway } from "./types";

export interface LLMFactoryConfig {
  /** Provider to use. Defaults to `AI_PROVIDER` env (or `openai`). */
  provider?: LLMProviderName;
  /** Model id override. Defaults to `AI_MODEL` env, then provider default. */
  model?: string;
  /** API key override. Defaults to the provider's env key. */
  apiKey?: string;
}

/**
 * Returns an `LLMGateway` for the configured provider.
 *
 * Provider is resolved from `AI_PROVIDER` (default `openai`), model from
 * `AI_MODEL`, and keys from `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` /
 * `GEMINI_API_KEY` / `TOKENROUTER_API_KEY` / `NVIDIA_API_KEY`. Pollinations
 * needs no key. Throws a clear error when the selected provider has no key
 * configured.
 */
export function getLLMGateway(config: LLMFactoryConfig = {}): LLMGateway {
  const provider = config.provider ?? getConfiguredProvider();
  const model = resolveModel(provider, config.model);

  if (provider === "anthropic") {
    const apiKey = config.apiKey ?? process.env.ANTHROPIC_API_KEY;
    if (!apiKey?.trim()) {
      throw new Error(
        "ANTHROPIC_API_KEY is not set. Add it to your environment to use the Anthropic provider, or set AI_PROVIDER=openai to use OpenAI.",
      );
    }
    return new AnthropicGateway({ apiKey, model });
  }

  if (provider === "gemini") {
    const apiKey = config.apiKey ?? process.env.GEMINI_API_KEY;
    if (!apiKey?.trim()) {
      throw new Error(
        "GEMINI_API_KEY is not set. Add it to your environment to use the Gemini provider, or set AI_PROVIDER=openai to use OpenAI.",
      );
    }
    return new GeminiGateway({ apiKey, model });
  }

  if (provider === "tokenrouter") {
    const apiKey = config.apiKey ?? process.env.TOKENROUTER_API_KEY;
    if (!apiKey?.trim()) {
      throw new Error(
        "TOKENROUTER_API_KEY is not set. Add it to your environment to use the TokenRouter provider.",
      );
    }
    return new TokenRouterGateway({ apiKey, model });
  }

  if (provider === "opencode") {
    const apiKey = config.apiKey ?? process.env.OPENCODE_API_KEY;
    if (!apiKey?.trim()) {
      throw new Error(
        "OPENCODE_API_KEY is not set. Add it to your environment to use the OpenCode Zen provider.",
      );
    }
    return new OpenCodeGateway({ apiKey, model });
  }

  if (provider === "nvidia") {
    const apiKey = config.apiKey ?? process.env.NVIDIA_API_KEY;
    if (!apiKey?.trim()) {
      throw new Error(
        "NVIDIA_API_KEY is not set. Generate one free at https://build.nvidia.com (open a model, Get API Key).",
      );
    }
    return new NvidiaGateway({ apiKey, model });
  }

  if (provider === "groq") {
    const apiKey = config.apiKey ?? process.env.GROQ_API_KEY;
    if (!apiKey?.trim()) {
      throw new Error(
        "GROQ_API_KEY is not set. Get a free key at https://console.groq.com/keys.",
      );
    }
    return new GroqGateway({ apiKey, model });
  }

  if (provider === "openrouter") {
    const apiKey = config.apiKey ?? process.env.OPENROUTER_API_KEY;
    if (!apiKey?.trim()) {
      throw new Error(
        "OPENROUTER_API_KEY is not set. Get a free key at https://openrouter.ai/keys.",
      );
    }
    return new OpenRouterGateway({ apiKey, model });
  }

  if (provider === "pollinations") {
    return new PollinationsTextGateway({
      apiKey: config.apiKey ?? process.env.POLLINATIONS_API_KEY ?? undefined,
      model,
    });
  }

  const apiKey = config.apiKey ?? process.env.OPENAI_API_KEY;
  if (!apiKey?.trim()) {
    throw new Error(
      "OPENAI_API_KEY is not set. Add it to your environment to use the OpenAI provider.",
    );
  }
  return new OpenAIGateway({ apiKey, model });
}

export {
  getConfiguredProvider,
  hasLLMProviderConfigured,
  type LLMProviderName,
};