import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { openAICompatibleOptions } from "./http";
import { parseJsonWithSchema } from "./json";
import { resolveModel, resolveTierModel, type LLMProviderName } from "./models";
import type { LLMGateway, LLMResponse, LLMOptions, StructuredOutputOptions } from "./types";

/**
 * Groq gateway (OpenAI-compatible HTTP API).
 *
 * Docs: https://console.groq.com/docs/openai
 * Base URL: `https://api.groq.com/openai/v1` — pass the Groq key (`gsk_…`)
 * as the OpenAI `apiKey` and it just works; no extra dependencies.
 *
 * Free-tier friendly: this account currently serves text on
 * `qwen/qwen3.8-27b` + `openai/gpt-oss-20b/120b` + `allam-2-7b`
 * (verified 2026-09-29 — older `llama-3.x-versatile/instant` ids now 404).
 * Default is `qwen/qwen3.8-27b`: non-reasoning, answers cleanly with JSON
 * mode, no thinking-token burn. Select via `AI_PROVIDER=groq`.
 */

export const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
export const GROQ_DEFAULT_MODEL = "qwen/qwen3.8-27b";
export const GROQ_LITE_MODEL = "qwen/qwen3.8-27b";

const STRUCTURED_OUTPUT_INSTRUCTION =
  "Respond with a single JSON object only. Do not include markdown, code fences, or any text outside the JSON.";

export interface GroqGatewayOptions {
  apiKey?: string;
  model?: string;
  baseURL?: string;
}

export class GroqGateway implements LLMGateway {
  private readonly client: OpenAI;
  private readonly defaultModel: string;
  /** Effective model id — switchable at runtime for lite-tier cost saving. */
  private currentModelId: string;

  constructor(options: GroqGatewayOptions = {}) {
    const apiKey = options.apiKey ?? process.env.GROQ_API_KEY;
    if (!apiKey?.trim()) {
      throw new Error(
        "GROQ_API_KEY is not set. Get a free key at https://console.groq.com/keys, or set AI_PROVIDER to another provider.",
      );
    }
    this.client = new OpenAI(
      openAICompatibleOptions({
        apiKey: apiKey.trim(),
        baseURL: options.baseURL ?? process.env.GROQ_BASE_URL ?? GROQ_BASE_URL,
      }),
    );
    this.defaultModel = resolveModel("groq", options.model);
    this.currentModelId = this.defaultModel;
  }

  /** Switch to the lite tier model (cheap extraction/formatting tasks). */
  setLiteModel(): void {
    this.currentModelId = resolveTierModel("groq", "lite");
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
    return resolveModel("groq", options?.model ?? this.currentModelId);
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
export const groqProviderName: LLMProviderName = "groq";
