import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { openAICompatibleOptions } from "./http";
import { parseJsonWithSchema } from "./json";
import { resolveModel, type LLMProviderName } from "./models";
import type { LLMGateway, LLMResponse, LLMOptions, StructuredOutputOptions } from "./types";

/**
 * TokenRouter gateway (OpenAI-compatible HTTP API).
 *
 * Used as an automatic fallback when the primary provider (Gemini) is
 * quota-blocked: routes detect nothing — the metered wrapper retries quota
 * errors here. Can also be selected directly via `AI_PROVIDER=tokenrouter`.
 *
 * Docs: https://api.tokenrouter.com/v1 (OpenAI chat-completions shape).
 */

export const TOKENROUTER_BASE_URL = "https://api.tokenrouter.com/v1";
export const TOKENROUTER_DEFAULT_MODEL = "z-ai/glm-5.3-free";

const STRUCTURED_OUTPUT_INSTRUCTION =
  "Respond with a single JSON object only. Do not include markdown, code fences, or any text outside the JSON.";

export interface TokenRouterGatewayOptions {
  apiKey?: string;
  model?: string;
  baseURL?: string;
}

export class TokenRouterGateway implements LLMGateway {
  private readonly client: OpenAI;
  private readonly defaultModel: string;
  private currentModelId: string;

  constructor(options: TokenRouterGatewayOptions = {}) {
    const apiKey = options.apiKey ?? process.env.TOKENROUTER_API_KEY;
    if (!apiKey?.trim()) {
      throw new Error(
        "TOKENROUTER_API_KEY is not set. Add it to your environment to use the TokenRouter fallback provider.",
      );
    }
    this.client = new OpenAI(
      openAICompatibleOptions({
        apiKey: apiKey.trim(),
        baseURL: options.baseURL ?? process.env.TOKENROUTER_BASE_URL ?? TOKENROUTER_BASE_URL,
      }),
    );
    this.defaultModel = resolveModel("tokenrouter", options.model);
    this.currentModelId = this.defaultModel;
  }

  /** No-op tier switch (single fallback model); kept for meter compatibility. */
  setLiteModel(): void {
    this.currentModelId = this.defaultModel;
  }

  /** Reset to the default model. */
  resetModel(): void {
    this.currentModelId = this.defaultModel;
  }

  /** The model the next call will use (for metering/logs). */
  getCurrentModel(): string {
    return this.currentModelId;
  }

  /** Usage of the last generateStructuredOutput call (read by the meter). */
  lastStructuredUsage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };

  /** Stop reason of the last structured call, for the meter's finishReason column. */
  lastStructuredFinishReason?: string;

  async generateText(prompt: string, options?: LLMOptions): Promise<LLMResponse> {
    const completion = await this.client.chat.completions.create({
      model: options?.model ?? this.currentModelId,
      messages: this.buildMessages(prompt, options),
      temperature: options?.temperature,
      max_tokens: options?.maxTokens,
      stop: options?.stop,
    });

    const choice = completion.choices[0];
    return {
      text: choice?.message?.content ?? "",
      usage: completion.usage
        ? {
            promptTokens: completion.usage.prompt_tokens,
            completionTokens: completion.usage.completion_tokens,
            totalTokens: completion.usage.total_tokens,
          }
        : undefined,
      finishReason: choice?.finish_reason ?? undefined,
      cached: (completion.usage?.prompt_tokens_details?.cached_tokens ?? 0) > 0,
      model: completion.model,
    };
  }

  async generateStructuredOutput<T>(prompt: string, schema: unknown, options?: StructuredOutputOptions): Promise<T> {
    const completion = await this.client.chat.completions.create({
      model: this.currentModelId,
      messages: this.buildMessages(prompt, {
        system: STRUCTURED_OUTPUT_INSTRUCTION,
        temperature: 0,
      }),
      temperature: 0,
      ...(options?.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
      response_format: { type: "json_object" },
    });

    const choice = completion.choices[0];
    if (completion.usage) {
      this.lastStructuredUsage = {
        promptTokens: completion.usage.prompt_tokens,
        completionTokens: completion.usage.completion_tokens,
        totalTokens: completion.usage.total_tokens,
      };
    }
    this.lastStructuredFinishReason = choice?.finish_reason ?? undefined;
    const text = choice?.message?.content ?? "";
    return parseJsonWithSchema<T>(text, schema);
  }

  private buildMessages(
    prompt: string,
    options?: LLMOptions,
  ): ChatCompletionMessageParam[] {
    const messages: ChatCompletionMessageParam[] = [];
    if (options?.system) {
      messages.push({ role: "system", content: options.system });
    }
    messages.push({ role: "user", content: prompt });
    return messages;
  }
}

/**
 * True when an LLM call failed for quota/capacity reasons and a fallback
 * provider should be tried: HTTP 429/503, quota/rate-limit/token-limit
 * messages, overloaded/high-demand signals from any provider SDK — plus
 * connection failures (e.g. the local opencode bridge is down), so a dead
 * primary endpoint degrades to the fallback instead of failing the request.
 */
export function isQuotaError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /\[429|\[503|\b429\b|\b503\b|quota|rate.?limit|token.?limit|exceeds|exceeded|exhausted|overloaded|high demand|insufficient|capacity|ECONNREFUSED|ECONNRESET|ENOTFOUND|EPIPE|socket hang up|fetch failed|failed to fetch|connection error|connection refused|network error|timeout|timed out|UNAVAILABLE|internal error/i.test(
    message,
  );
}

// Keeps the provider name useful for logging/factory introspection.
export const tokenRouterProviderName: LLMProviderName = "tokenrouter";
