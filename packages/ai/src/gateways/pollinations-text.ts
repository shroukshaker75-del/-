import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { openAICompatibleOptions } from "./http";
import { parseJsonWithSchema } from "./json";
import { resolveModel, resolveTierModel, type LLMProviderName } from "./models";
import type { LLMGateway, LLMResponse, LLMOptions, StructuredOutputOptions } from "./types";

/**
 * Pollinations.ai free text gateway (OpenAI-compatible HTTP API).
 *
 * Keyless last-resort fallback: `https://text.pollinations.ai/openai` serves
 * free chat completions with no API key, so form helpers ("Fill in for me")
 * keep working when every keyed provider is quota-blocked or down. An
 * optional `POLLINATIONS_API_KEY` (same key as the image tier) raises rate
 * limits when set; anonymous requests simply omit meaningful auth.
 *
 * Trade-off: the free pool is rate-limited and weaker than Gemini/GPT-class
 * models, so this sits LAST in the failover chain — it only answers when
 * nothing else can. Never set it as `AI_PROVIDER` for quality-sensitive
 * features unless you accept that.
 */

export const POLLINATIONS_TEXT_BASE_URL = "https://text.pollinations.ai/openai";
export const POLLINATIONS_TEXT_DEFAULT_MODEL = "openai";
export const POLLINATIONS_TEXT_LITE_MODEL = "openai";

/** Placeholder Bearer sent when no key is configured (verified accepted). */
const ANONYMOUS_API_KEY = "pollinations-free";

const STRUCTURED_OUTPUT_INSTRUCTION =
  "Respond with a single JSON object only. Do not include markdown, code fences, or any text outside the JSON.";

export interface PollinationsTextGatewayOptions {
  apiKey?: string;
  model?: string;
  baseURL?: string;
}

export class PollinationsTextGateway implements LLMGateway {
  private readonly client: OpenAI;
  private readonly defaultModel: string;
  /** Effective model id — switchable at runtime for lite-tier cost saving. */
  private currentModelId: string;

  constructor(options: PollinationsTextGatewayOptions = {}) {
    const apiKey =
      options.apiKey ?? process.env.POLLINATIONS_API_KEY?.trim() ?? undefined;
    this.client = new OpenAI(
      openAICompatibleOptions({
        apiKey: apiKey && apiKey.length > 0 ? apiKey : ANONYMOUS_API_KEY,
        baseURL:
          options.baseURL ??
          process.env.POLLINATIONS_TEXT_BASE_URL ??
          POLLINATIONS_TEXT_BASE_URL,
      }),
    );
    this.defaultModel = resolveModel("pollinations", options.model);
    this.currentModelId = this.defaultModel;
  }

  /** Switch to the lite tier model (cheap extraction/formatting tasks). */
  setLiteModel(): void {
    this.currentModelId = resolveTierModel("pollinations", "lite");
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
      finishReason: choice?.finish_reason,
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
    return resolveModel("pollinations", options?.model ?? this.currentModelId);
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
export const pollinationsProviderName: LLMProviderName = "pollinations";
