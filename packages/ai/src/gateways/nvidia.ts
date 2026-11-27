import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { openAICompatibleOptions } from "./http";
import { parseJsonWithSchema } from "./json";
import { resolveModel, resolveTierModel, type LLMProviderName } from "./models";
import type { LLMGateway, LLMResponse, LLMOptions, StructuredOutputOptions } from "./types";

/**
 * NVIDIA hosted-inference gateway (OpenAI-compatible HTTP API).
 *
 * This is the CLOUD API at `https://integrate.api.nvidia.com/v1` — no Docker,
 * no NIM container download, no GPU needed. It serves the same model family
 * as the self-hosted NIMs (including DeepSeek distills, Nemotron, Llama,
 * Mistral, Qwen) from NVIDIA's infrastructure.
 *
 * Key: sign in at https://build.nvidia.com, open any model, "Get API Key".
 * The key starts with `nvapi-`. Note an NGC / nvcr.io container-pull key is
 * NOT entitled for hosted chat completions ("Function ... Not found for
 * account") — generate the key from build.nvidia.com instead.
 *
 * Select directly via `AI_PROVIDER=nvidia`, or leave it as an automatic
 * fallback via `NVIDIA_API_KEY` (see `ai-gateway.ts`).
 */

export const NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";
// Verified working 2026-09-28 against the hosted cloud API: most listed
// models return "Function ... Not found for account" for NGC pull keys, but
// this one answers. It is a reasoning model — it spends a few hundred
// thinking tokens before the answer, so callers must allow generous
// maxTokens (autofill's 2048 is fine; small caps risk truncated JSON).
export const NVIDIA_DEFAULT_MODEL = "meta/muse-glimmer-30b";
export const NVIDIA_LITE_MODEL = "meta/muse-glimmer-30b";

const STRUCTURED_OUTPUT_INSTRUCTION =
  "Respond with a single JSON object only. Do not include markdown, code fences, or any text outside the JSON.";

/**
 * Minimum token budget for any NVIDIA call. The working hosted model
 * (meta/muse-glimmer-30b) is a REASONING model: it spends thousands of
 * thinking tokens before the answer. Verified 2026-09-28: a 2048 cap ends
 * with `finish=length` and EMPTY content (all budget burned thinking),
 * while 8192 returns a full stop with ~3.5k thinking tokens + the answer.
 * Callers that pass a smaller cap (autofill sends 2048) get raised to this
 * floor instead of a guaranteed truncation.
 */
const MIN_TOKEN_BUDGET = 8192;

export interface NvidiaGatewayOptions {
  apiKey?: string;
  model?: string;
  baseURL?: string;
}

export class NvidiaGateway implements LLMGateway {
  private readonly client: OpenAI;
  private readonly defaultModel: string;
  /** Effective model id — switchable at runtime for lite-tier cost saving. */
  private currentModelId: string;

  constructor(options: NvidiaGatewayOptions = {}) {
    const apiKey = options.apiKey ?? process.env.NVIDIA_API_KEY;
    if (!apiKey?.trim()) {
      throw new Error(
        "NVIDIA_API_KEY is not set. Generate one free at https://build.nvidia.com (open a model, Get API Key), or set AI_PROVIDER to another provider.",
      );
    }
    this.client = new OpenAI(
      openAICompatibleOptions({
        apiKey: apiKey.trim(),
        baseURL: options.baseURL ?? process.env.NVIDIA_BASE_URL ?? NVIDIA_BASE_URL,
      }),
    );
    this.defaultModel = resolveModel("nvidia", options.model);
    this.currentModelId = this.defaultModel;
  }

  /** Switch to the lite tier model (cheap extraction/formatting tasks). */
  setLiteModel(): void {
    this.currentModelId = resolveTierModel("nvidia", "lite");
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
      max_tokens: Math.max(options?.maxTokens ?? MIN_TOKEN_BUDGET, MIN_TOKEN_BUDGET),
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
      max_tokens: Math.max(options?.maxTokens ?? MIN_TOKEN_BUDGET, MIN_TOKEN_BUDGET),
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
    return resolveModel("nvidia", options?.model ?? this.currentModelId);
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
export const nvidiaProviderName: LLMProviderName = "nvidia";
