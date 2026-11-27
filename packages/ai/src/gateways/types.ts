// Provider gateway interfaces (no implementations).

export interface LLMOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  system?: string;
  stop?: string[];
  metadata?: Record<string, unknown>;
}

export interface LLMResponse {
  text: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  finishReason?: string;
  model?: string;
  /** Grounding citations (title + uri) when the call used search grounding. */
  sources?: Array<{ title: string; uri: string }>;
  /** True when the provider executed the call with search grounding. */
  grounded?: boolean;
  /** True when the input was served from a (implicit) context cache. */
  cached?: boolean;
}

/**
 * Optional extension of LLMGateway for providers that support search grounding
 * (e.g. Gemini with Google Search). Implemented by GeminiGateway; callers
 * should feature-detect via `instanceof` or `"generateTextWithSearch" in gw`.
 */
export interface GroundedLLMGateway extends LLMGateway {
  generateTextWithSearch(prompt: string, options?: LLMOptions): Promise<LLMResponse>;
}

/** A single recorded AI call (metering). */
export interface AiCallRecord {
  feature: string;
  step?: string;
  model: string;
  grounded: boolean;
  cached: boolean;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  durationMs: number;
  success: boolean;
  /** Provider stop reason, when reported. `MAX_TOKENS` means the answer was
   *  truncated — a retry with the same cap will truncate the same way. */
  finishReason?: string;
  /** Tenant the call was made for (appended by the sink). */
  orgId?: string;
}

/** Sink for metering records; implementations persist (e.g. AiUsage table). */
export interface AiUsageSink {
  record(entry: AiCallRecord): void;
}

export interface ImageOptions {
  model?: string;
  size?: string;
  quality?: string;
  metadata?: Record<string, unknown>;
  /** Optional reference image for image-to-image generation (base64, no data-URI prefix). */
  referenceImage?: { data: string; mimeType: string };
}

export interface ImageResponse {
  url: string;
  contentType?: string;
  width?: number;
  height?: number;
  metadata?: Record<string, unknown>;
}

export interface VideoOptions {
  model?: string;
  aspectRatio?: string;
  durationSeconds?: number;
  metadata?: Record<string, unknown>;
}

export interface VideoResponse {
  /**
   * Absolute URL of the finished video when the provider hosts it. Optional:
   * Veo returns only a long-running operation with no hosted url, so media
   * gateways that drain bytes locally omit this and expose state via metadata.
   */
  url?: string;
  contentType?: string;
  durationSeconds?: number;
  metadata?: Record<string, unknown>;
}

export interface StructuredOutputOptions {
  /** Per-call output cap. When omitted each gateway falls back to its own
   *  default (e.g. Gemini 8192) so research/persona calls stay untouched. */
  maxTokens?: number;
}

export interface LLMGateway {
  generateText(prompt: string, options?: LLMOptions): Promise<LLMResponse>;
  generateStructuredOutput<T>(
    prompt: string,
    schema: unknown,
    options?: StructuredOutputOptions,
  ): Promise<T>;
}

export interface ImageGateway {
  generate(prompt: string, options?: ImageOptions): Promise<ImageResponse>;
}

export interface VideoGateway {
  generate(prompt: string, options?: VideoOptions): Promise<VideoResponse>;
}
