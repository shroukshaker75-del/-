import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { openAICompatibleOptions } from "./http";
import { parseJsonWithSchema } from "./json";
import { resolveModel, resolveTierModel, type LLMProviderName } from "./models";
import type { LLMGateway, LLMResponse, LLMOptions, StructuredOutputOptions } from "./types";

/**
 * OpenCode Zen gateway (OpenAI-compatible HTTP API).
 *
 * Zen is OpenCode's curated model gateway (https://opencode.ai/zen). It exposes
 * an OpenAI chat-completions surface at `https://opencode.ai/zen/v1`, so this
 * gateway is a thin OpenAI-compatible client that also implements the
 * meter-compatible surface (lite-tier switching + structured usage) so it can
 * be wrapped by `meterGemini` like any other provider.
 *
 * Free-tier models (big-pickle, mimo-v2.5-free) reject direct API calls with
 * HTTP 403 ("can only be used from within OpenCode"). For those, set
 * `OPENCODE_BASE_URL` to the local opencode-gateway bridge (apps/opencode-gateway)
 * which exposes an `opencode serve` instance as OpenAI `/v1/chat/completions`.
 *
 * Default models are the free Zen tier: `big-pickle` (full quality) and
 * `mimo-v2.5-free` (lite). Everything can be overridden via env vars or
 * constructor options.
 */

export const OPENCODE_BASE_URL = "https://opencode.ai/zen/v1";
export const OPENCODE_DEFAULT_MODEL = "big-pickle";
export const OPENCODE_LITE_MODEL = "mimo-v2.5-free";

const STRUCTURED_OUTPUT_INSTRUCTION =
  "Respond with a single JSON object only. Do not include markdown, code fences, or any text outside the JSON.";

export interface OpenCodeGatewayOptions {
  apiKey?: string;
  model?: string;
  baseURL?: string;
}

export class OpenCodeGateway implements LLMGateway {
  private readonly client: OpenAI;
  private readonly defaultModel: string;
  /** Effective model id — switchable at runtime for lite-tier cost saving. */
  private currentModelId: string;

  constructor(options: OpenCodeGatewayOptions = {}) {
    const apiKey = options.apiKey ?? process.env.OPENCODE_API_KEY;
    if (!apiKey?.trim()) {
      throw new Error(
        "OPENCODE_API_KEY is not set. Add it to your environment to use the OpenCode Zen provider.",
      );
    }
    this.client = new OpenAI(
      openAICompatibleOptions({
        apiKey: apiKey.trim(),
        baseURL: options.baseURL ?? process.env.OPENCODE_BASE_URL ?? OPENCODE_BASE_URL,
      }),
    );
    this.defaultModel = resolveModel("opencode", options.model);
    this.currentModelId = this.defaultModel;
  }

  /** Switch to the lite tier model (cheap extraction/formatting tasks). */
  setLiteModel(): void {
    this.currentModelId = resolveTierModel("opencode", "lite");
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

  /**
   * Stop reason of the last structured call. Set from the FIRST attempt only:
   * if the model truncated, that `length` is the root cause and the JSON
   * re-emit repair that follows is just the symptom. The meter's finishReason
   * column exists to catch exactly that.
   */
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
      // The bridge fronts an `opencode serve` agent whose own system prompt is
      // served from the provider cache on every call, so this is true for
      // effectively every opencode call and is what makes prompt_tokens look
      // ~12x larger than the fresh input.
      cached: (completion.usage?.prompt_tokens_details?.cached_tokens ?? 0) > 0,
      model: completion.model,
    };
  }

  async generateStructuredOutput<T>(prompt: string, schema: unknown, options?: StructuredOutputOptions): Promise<T> {
    const request = (messages: ChatCompletionMessageParam[]) =>
      this.client.chat.completions.create({
        model: this.currentModelId,
        messages,
        temperature: 0,
        ...(options?.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
        response_format: { type: "json_object" },
      });

    const completion = await request(
      this.buildMessages(prompt, {
        system: STRUCTURED_OUTPUT_INSTRUCTION,
        temperature: 0,
      }),
    );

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
    try {
      return parseJsonWithSchema<T>(text, schema);
    } catch {
      // Free-tier models behind the local bridge sometimes answer in markdown
      // despite response_format/json instructions — one self-repair pass that
      // asks the model to re-emit its own answer as strict JSON.
      const repair = await request([
        { role: "system", content: STRUCTURED_OUTPUT_INSTRUCTION },
        { role: "user", content: prompt },
        { role: "assistant", content: text.slice(0, 4000) },
        {
          role: "user",
          content:
            "Re-emit your previous answer as a single JSON object only. No markdown, no fences, no prose.",
        },
      ]);
      const repairText = repair.choices[0]?.message?.content ?? "";
      if (repair.usage) {
        this.lastStructuredUsage = {
          promptTokens: (this.lastStructuredUsage?.promptTokens ?? 0) + repair.usage.prompt_tokens,
          completionTokens: (this.lastStructuredUsage?.completionTokens ?? 0) + repair.usage.completion_tokens,
          totalTokens: (this.lastStructuredUsage?.totalTokens ?? 0) + repair.usage.total_tokens,
        };
      }
      return parseJsonWithSchema<T>(repairText, schema);
    }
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
export const openCodeProviderName: LLMProviderName = "opencode";