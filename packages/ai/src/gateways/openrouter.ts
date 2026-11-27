import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { openAICompatibleOptions } from "./http";
import { parseJsonWithSchema } from "./json";
import { resolveModel, resolveTierModel, type LLMProviderName } from "./models";
import type { LLMGateway, LLMResponse, LLMOptions, StructuredOutputOptions } from "./types";

/**
 * OpenRouter gateway (OpenAI-compatible HTTP API).
 *
 * Docs: https://openrouter.ai/docs/quickstart
 * Base URL: `https://openrouter.ai/api/v1`. Same OpenAI chat-completions
 * shape; free models carry a `:free` suffix and cost $0 (this key's free
 * tier: 50 req/day, verified 2026-09-29 via `/api/v1/auth/key`).
 *
 * Default is `liquid/lfm-2.5-2.6b:free` — verified 2026-09-29 to answer a
 * plain prompt with `finish=stop` and exact content, where several sibling
 * `:free` ids were upstream-429 or burned the whole budget on thinking
 * tokens. Override with `OPENROUTER_MODEL` / `AI_MODEL`.
 *
 * Attribution headers (`HTTP-Referer` / `X-Title`) are optional for rankings;
 * they are sent with a local default so free-tier calls are well-formed.
 * Select via `AI_PROVIDER=openrouter`.
 */

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const OPENROUTER_DEFAULT_MODEL = "liquid/lfm-2.5-2.6b:free";
export const OPENROUTER_LITE_MODEL = "liquid/lfm-2.5-2.6b:free";

const STRUCTURED_OUTPUT_INSTRUCTION =
  "Respond with a single JSON object only. Do not include markdown, code fences, or any text outside the JSON.";

export interface OpenRouterGatewayOptions {
  apiKey?: string;
  model?: string;
  baseURL?: string;
  siteURL?: string;
  siteTitle?: string;
}

export class OpenRouterGateway implements LLMGateway {
  private readonly client: OpenAI;
  private readonly defaultModel: string;
  /** Effective model id — switchable at runtime for lite-tier cost saving. */
  private currentModelId: string;

  constructor(options: OpenRouterGatewayOptions = {}) {
    const apiKey = options.apiKey ?? process.env.OPENROUTER_API_KEY;
    if (!apiKey?.trim()) {
      throw new Error(
        "OPENROUTER_API_KEY is not set. Get a free key at https://openrouter.ai/keys, or set AI_PROVIDER to another provider.",
      );
    }
    const siteURL =
      options.siteURL ??
      process.env.OPENROUTER_SITE_URL ??
      process.env.OAUTH_BASE_URL ??
      "http://localhost:3000";
    const siteTitle =
      options.siteTitle ?? process.env.OPENROUTER_SITE_TITLE ?? "AI Marketing OS";
    this.client = new OpenAI({
      ...openAICompatibleOptions({
        apiKey: apiKey.trim(),
        baseURL: options.baseURL ?? process.env.OPENROUTER_BASE_URL ?? OPENROUTER_BASE_URL,
      }),
      defaultHeaders: {
        "HTTP-Referer": siteURL,
        "X-Title": siteTitle,
      },
    });
    this.defaultModel = resolveModel("openrouter", options.model);
    this.currentModelId = this.defaultModel;
  }

  /** Switch to the lite tier model (cheap extraction/formatting tasks). */
  setLiteModel(): void {
    this.currentModelId = resolveTierModel("openrouter", "lite");
  }

  /** Reset to the full tier default model. */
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
      model: this.resolveModel(options),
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

  private resolveModel(options?: LLMOptions): string {
    return resolveModel("openrouter", options?.model ?? this.currentModelId);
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

// Keeps the provider name useful for logging/factory introspection.
export const openRouterProviderName: LLMProviderName = "openrouter";
