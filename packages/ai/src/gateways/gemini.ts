import {
  GoogleGenerativeAI,
  type GenerativeModel,
  type GenerateContentRequest,
} from "@google/generative-ai";
import { z } from "zod";
import { extractJsonValue } from "./json";
import { zodToResponseSchema } from "./zod-json-schema";
import { resolveModel, resolveTierModel, type LLMProviderName } from "./models";
import type { LLMGateway, LLMResponse, LLMOptions, StructuredOutputOptions } from "./types";

/**
 * Structured-output instruction appended to every `generateStructuredOutput`
 * prompt and used with `responseMimeType: "application/json"` so the model is
 * strongly encouraged to emit a bare JSON object.
 */
const STRUCTURED_OUTPUT_INSTRUCTION =
  "Respond with a single JSON object only. Match the exact JSON schema described in the request. Do not include markdown, code fences, explanations, or any text outside the JSON.";

const MAX_STRUCTURED_OUTPUT_TOKENS = 8192;

const GEMINI_FALLBACK_MODEL = "gemini-flash-latest";

const RETRY_BASE_DELAY_MS = 1000;
const RETRY_MAX_DELAY_MS = 30000;
const RETRY_MAX_ATTEMPTS = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomJitter(ms: number): number {
  return Math.random() * ms;
}

async function retryWithBackoff<T>(fn: () => Promise<T>, isRetryable: (e: unknown) => boolean): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < RETRY_MAX_ATTEMPTS; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt < RETRY_MAX_ATTEMPTS - 1 && isRetryable(error)) {
        const delay = Math.min(RETRY_BASE_DELAY_MS * Math.pow(2, attempt), RETRY_MAX_DELAY_MS);
        const jitter = randomJitter(500);
        console.warn(`[gemini] attempt ${attempt + 1} failed, retrying in ${Math.round(delay + jitter)}ms...`);
        await sleep(delay + jitter);
      } else {
        throw error;
      }
    }
  }
  throw lastError;
}

/** True when a Gemini API error is transient (429 quota / 503 high demand). */
function isTransientGeminiError(error: unknown): boolean {
  return error instanceof Error && /\[429|\[503|quota|high demand/i.test(error.message);
}

function summarizeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 160);
}

/**
 * Wraps a system prompt in the `Content` shape the REST API requires.
 *
 * The SDK's types accept a bare string and pass it straight through, but
 * `v1beta` validates `systemInstruction` as a `Content` message, so a string
 * comes back `[400] Invalid value at 'system_instruction'`. Verified against
 * the live API: the same request with a string fails 3/3, as a `Content`
 * object it succeeds.
 */
function toSystemInstruction(text: string): import("@google/generative-ai").Content {
  return { role: "system", parts: [{ text }] };
}

export interface GeminiGatewayOptions {
  apiKey?: string;
  model?: string;
}

export class GeminiGateway implements LLMGateway {
  private readonly client: GoogleGenerativeAI;
  private readonly defaultModel: string;
  /** Effective model id — switchable at runtime for lite-tier cost saving. */
  private currentModelId: string;

  constructor(options: GeminiGatewayOptions = {}) {
    const apiKey = options.apiKey ?? process.env.GEMINI_API_KEY;
    if (!apiKey?.trim()) {
      throw new Error(
        "GEMINI_API_KEY is not set. Add it to your environment to use the Gemini provider.",
      );
    }
    this.client = new GoogleGenerativeAI(apiKey);
    this.defaultModel = resolveModel("gemini", options.model);
    this.currentModelId = this.defaultModel;
  }

  /** Switch to the lite tier model (cheap extraction/formatting tasks). */
  setLiteModel(): void {
    this.currentModelId = resolveTierModel("gemini", "lite");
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
   * Stop reason of the last generateStructuredOutput call (read by the meter).
   * Structured output returns the parsed value, not the raw response, so this is
   * the only way the caller learns WHY a call produced nothing: `MAX_TOKENS`
   * (truncated JSON), `SAFETY` / `RECITATION` (blocked), or `STOP` (fine).
   */
  lastStructuredFinishReason?: string;

  async generateText(prompt: string, options?: LLMOptions): Promise<LLMResponse> {
    const response = await this.generateWithFallback(prompt, options);
    return this.toLLMResponse(response, options?.model ?? this.defaultModel);
  }

  /**
   * Generates text with Google Search grounding enabled. Returns the text
   * plus the grounding citations collected from the response metadata.
   * Structured output (JSON mode) cannot be combined with grounding in one
   * call, so callers that need both run two phases.
   */
  async generateTextWithSearch(prompt: string, options?: LLMOptions): Promise<LLMResponse> {
    const request = this.buildRequest(prompt, options);
    request.tools = [{ googleSearchRetrieval: {} }];
    const response = await this.generateWithFallback(prompt, options, request);
    return this.toLLMResponse(response, options?.model ?? this.defaultModel, true);
  }

  /**
   * Runs a generateContent call on the resolved model, retrying once on the
   * stable -latest alias when the default model is quota-blocked (429) or
   * saturated (503). Shared by both text paths.
   */
  private async generateWithFallback(
    prompt: string,
    options: LLMOptions | undefined,
    request?: import("@google/generative-ai").GenerateContentRequest,
  ) {
    const baseRequest = request ?? this.buildRequest(prompt, options);

    return retryWithBackoff(async () => {
      const model = this.getModel(options?.model);
      try {
        return await model.generateContent(baseRequest);
      } catch (error) {
        if (isTransientGeminiError(error) && this.defaultModel !== GEMINI_FALLBACK_MODEL) {
          console.warn(
            `[gemini] ${this.defaultModel} unavailable (${summarizeError(error)}) — retrying with ${GEMINI_FALLBACK_MODEL}`,
          );
          const fallback = this.getModel(GEMINI_FALLBACK_MODEL);
          return await fallback.generateContent(baseRequest);
        }
        throw error;
      }
    }, isTransientGeminiError);
  }

  /** Maps a raw Gemini response into our LLMResponse (sources when grounded). */
  private toLLMResponse(
    result: Awaited<ReturnType<GenerativeModel["generateContent"]>>,
    modelId: string,
    grounded = false,
  ): LLMResponse {
    const response = result.response;
    const candidate = response.candidates?.[0];
    const text =
      candidate?.content?.parts
        ?.map((part) => part.text ?? "")
        .filter((part) => part.length > 0)
        .join("") ?? "";

    const base: LLMResponse = {
      text: text ?? "",
      usage: response.usageMetadata
        ? {
            promptTokens: response.usageMetadata.promptTokenCount ?? 0,
            completionTokens: response.usageMetadata.candidatesTokenCount ?? 0,
            totalTokens: response.usageMetadata.totalTokenCount ?? 0,
          }
        : undefined,
      finishReason: candidate?.finishReason ?? undefined,
      model: modelId,
    };

    if (!grounded) return base;

    const sources = (candidate?.groundingMetadata?.groundingChunks ?? [])
      .map((chunk) => {
        const web = chunk.web;
        if (!web?.uri) return null;
        return { title: web.title ?? web.uri, uri: web.uri };
      })
      .filter((source): source is { title: string; uri: string } => source !== null);

    return { ...base, sources, grounded: true };
  }

  async generateStructuredOutput<T>(prompt: string, schema: unknown, options?: StructuredOutputOptions): Promise<T> {
    // The schema is shown to the model, not just used to check it afterwards.
    // Without `responseSchema` the only constraint is "reply with JSON", and a
    // model left that loose will happily run a phrase to the token ceiling and
    // hand back unterminated JSON — measured 0/5 usable on the landing-copy
    // schemas before this, 5/5 after.
    const responseSchema = zodToResponseSchema(schema);
    // The SDK types Schema["type"] as a literal union while the converter emits
    // plain JSON Schema strings. The wire payload is identical, so the cast is
    // only to bridge those two spellings of the same shape.
    type SdkResponseSchema = NonNullable<
      NonNullable<GenerateContentRequest["generationConfig"]>["responseSchema"]
    >;
    const structuredRequest: GenerateContentRequest = {
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      systemInstruction: toSystemInstruction(STRUCTURED_OUTPUT_INSTRUCTION),
      generationConfig: {
        temperature: 0,
        // Per-call cap: interview passes 1024, research/persona keep 8192.
        maxOutputTokens: options?.maxTokens ?? MAX_STRUCTURED_OUTPUT_TOKENS,
        responseMimeType: "application/json",
        ...(responseSchema
          ? { responseSchema: responseSchema as unknown as SdkResponseSchema }
          : {}),
      },
    };

    const attemptRequest = async (modelId?: string) => {
      const model = this.getModel(modelId);
      return model.generateContent(structuredRequest);
    };

    let result: Awaited<ReturnType<GenerativeModel["generateContent"]>>;
    try {
      result = await retryWithBackoff(
        async () => {
          try {
            return await attemptRequest(this.currentModelId);
          } catch (error) {
            if (isTransientGeminiError(error) && this.currentModelId !== GEMINI_FALLBACK_MODEL) {
              console.warn(
                `[gemini] ${this.currentModelId} unavailable (${summarizeError(error)}) — retrying with ${GEMINI_FALLBACK_MODEL}`,
              );
              return await attemptRequest(GEMINI_FALLBACK_MODEL);
            }
            throw error;
          }
        },
        isTransientGeminiError,
      );
    } catch (error) {
      throw error;
    }

    // Record usage where the metering wrapper can read it (structured output
    // returns the parsed value, not the raw response).
    const usageMeta = result.response.usageMetadata;
    this.lastStructuredUsage = usageMeta
      ? {
          promptTokens: usageMeta.promptTokenCount ?? 0,
          completionTokens: usageMeta.candidatesTokenCount ?? 0,
          totalTokens: usageMeta.totalTokenCount ?? 0,
        }
      : undefined;
    this.lastStructuredFinishReason = result.response.candidates?.[0]?.finishReason;

    const raw = result.response.text();
    const zodSchema = schema as z.ZodType<unknown>;
    const value = extractJsonValue(raw);
    const parsed = zodSchema.safeParse(value);
    if (!parsed.success) {
      throw new Error(
        `Gemini structured output failed schema validation ` +
          `(finishReason=${this.lastStructuredFinishReason ?? "none"}): ${parsed.error.message}`,
      );
    }
    return parsed.data as T;
  }

  private getModel(model?: string): GenerativeModel {
    const modelId = resolveModel("gemini", model ?? this.currentModelId);
    return this.client.getGenerativeModel({ model: modelId });
  }

  private buildRequest(prompt: string, options?: LLMOptions): GenerateContentRequest {
    const request: GenerateContentRequest = {
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {},
    };

    if (options?.system) {
      request.systemInstruction = toSystemInstruction(options.system);
    }
    if (options?.temperature !== undefined) {
      request.generationConfig!.temperature = options.temperature;
    }
    if (options?.maxTokens !== undefined) {
      request.generationConfig!.maxOutputTokens = options.maxTokens;
    }
    if (options?.stop?.length) {
      request.generationConfig!.stopSequences = options.stop;
    }

    return request;
  }
}

// Keeps the provider name useful for logging/factory introspection.
export const geminiProviderName: LLMProviderName = "gemini";