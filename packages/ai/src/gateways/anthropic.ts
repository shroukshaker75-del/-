import Anthropic from "@anthropic-ai/sdk";
import { AI_MAX_RETRIES, AI_REQUEST_TIMEOUT_MS } from "./http";
import { parseJsonWithSchema } from "./json";
import { resolveModel, type LLMProviderName } from "./models";
import type { LLMGateway, LLMResponse, LLMOptions, StructuredOutputOptions } from "./types";

/**
 * Tool used for Anthropic structured generation. The model is forced to call
 * this tool with a JSON object matching the shape described in the prompt; the
 * resulting `tool_use` input is then validated against the caller's Zod schema.
 */
const STRUCTURED_OUTPUT_TOOL_NAME = "structured_output";

const STRUCTURED_OUTPUT_TOOL: Anthropic.Tool = {
  name: STRUCTURED_OUTPUT_TOOL_NAME,
  description:
    "Return the structured data described in the user's latest prompt as a single JSON object. The object must match the exact JSON schema described in the prompt.",
  input_schema: { type: "object", properties: {} },
};

export interface AnthropicGatewayOptions {
  apiKey?: string;
  model?: string;
}

export class AnthropicGateway implements LLMGateway {
  private readonly client: Anthropic;
  private readonly defaultModel: string;

  constructor(options: AnthropicGatewayOptions = {}) {
    const apiKey = options.apiKey ?? process.env.ANTHROPIC_API_KEY;
    if (!apiKey?.trim()) {
      throw new Error(
        "ANTHROPIC_API_KEY is not set. Add it to your environment to use the Anthropic provider.",
      );
    }
    this.client = new Anthropic({ apiKey, timeout: AI_REQUEST_TIMEOUT_MS, maxRetries: AI_MAX_RETRIES });
    this.defaultModel = resolveModel("anthropic", options.model);
  }

  async generateText(prompt: string, options?: LLMOptions): Promise<LLMResponse> {
    const response = await this.client.messages.create({
      model: this.resolveModel(options),
      system: options?.system,
      messages: [{ role: "user", content: prompt }],
      max_tokens: options?.maxTokens ?? 2048,
      // Newer Claude models reject non-default sampling parameters, so we only
      // pass temperature when the caller explicitly asks for it.
      ...(options?.temperature !== undefined
        ? { temperature: options.temperature }
        : {}),
      ...(options?.stop?.length ? { stop_sequences: options.stop } : {}),
    });

    return {
      text: response.content
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join(""),
      usage: response.usage
        ? {
            promptTokens: response.usage.input_tokens,
            completionTokens: response.usage.output_tokens,
            totalTokens: response.usage.input_tokens + response.usage.output_tokens,
          }
        : undefined,
      finishReason: response.stop_reason ?? undefined,
      model: response.model,
    };
  }

  async generateStructuredOutput<T>(prompt: string, schema: unknown, options?: StructuredOutputOptions): Promise<T> {
    const response = await this.client.messages.create({
      model: this.defaultModel,
      system: STRUCTURED_OUTPUT_INSTRUCTION,
      messages: [{ role: "user", content: prompt }],
      max_tokens: options?.maxTokens ?? 4096,
      tools: [STRUCTURED_OUTPUT_TOOL],
      tool_choice: { type: "tool", name: STRUCTURED_OUTPUT_TOOL_NAME },
    });

    const toolUse = response.content.find((block) => block.type === "tool_use");
    if (!toolUse || toolUse.type !== "tool_use") {
      throw new Error(
        "Anthropic did not return a structured tool call for the requested output.",
      );
    }

    const raw = JSON.stringify(toolUse.input);
    return parseJsonWithSchema<T>(raw, schema);
  }

  private resolveModel(options?: LLMOptions): string {
    return resolveModel("anthropic", options?.model ?? this.defaultModel);
  }
}

const STRUCTURED_OUTPUT_INSTRUCTION =
  "Return the structured data as a single JSON object (the tool input). The object must match the exact JSON shape described in the request. Do not add explanations outside the JSON.";

// Keeps the provider name useful for logging/factory introspection.
export const anthropicProviderName: LLMProviderName = "anthropic";