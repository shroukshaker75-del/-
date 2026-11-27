// ─── Gemini media gateways (Features 14 + 15: image + video) ─────────────────
// REST calls against generativelanguage.googleapis.com with GEMINI_API_KEY,
// mirroring the env-key resolution + error style of gemini.ts. The image
// model returns inline base64 (data-URI in `url`); the video model starts a
// long-running operation that pollVideoOperation drains into inline bytes.

import type {
  ImageGateway,
  ImageOptions,
  ImageResponse,
  VideoGateway,
  VideoOptions,
  VideoResponse,
} from "./types";

/** Default image model (current Gemini flash image generation). */
export const DEFAULT_IMAGE_MODEL = "gemini-3.1-flash-image";

/** Default video model (Veo fast tier — the API's current long-running generator). */
export const DEFAULT_VIDEO_MODEL = "veo-3.1-fast-generate-preview";

/** Base URL for the Gemini REST API (overridable for tests/proxies). */
const GEMINI_BASE_URL =
  process.env.GEMINI_BASE_URL?.trim() || "https://generativelanguage.googleapis.com";

export interface GeminiMediaGatewayOptions {
  apiKey?: string;
  baseUrl?: string;
}

function requireApiKey(explicit?: string): string {
  const apiKey = explicit ?? process.env.GEMINI_API_KEY;
  if (!apiKey?.trim()) {
    throw new Error(
      "GEMINI_API_KEY is not set. Add it to your environment to use the Gemini media provider.",
    );
  }
  return apiKey.trim();
}

function resolveBaseUrl(explicit?: string): string {
  return explicit ?? GEMINI_BASE_URL;
}

async function postJson(url: string, apiKey: string, body: unknown): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    const status = response.status;
    // Provide actionable error messages for common Veo API issues
    if (status === 403 || status === 400) {
      if (/billing.*not.*enabled|billing account|project.*not.*enabled/i.test(text)) {
        throw new Error("Veo API requires a Google Cloud project with billing enabled. Free tier API keys from Google AI Studio do not have access to Veo models. Please enable billing on your Google Cloud project or use a Vertex AI endpoint.");
      }
      if (/quota|RESOURCE_EXHAUSTED|rate limit/i.test(text)) {
        throw new Error("Veo API quota exceeded. Please check your Google Cloud quota limits or wait before retrying.");
      }
      if (/model.*not.*found|not.*supported|PERMISSION_DENIED/i.test(text)) {
        throw new Error("Veo model not available for this API key. Veo 3.1 Fast requires a paid Google Cloud project with the Vertex AI API enabled.");
      }
    }
    throw new Error(`Gemini media API error ${status}: ${text.slice(0, 300)}`);
  }
  return (await response.json()) as unknown;
}

async function getJson(url: string, apiKey: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { "x-goog-api-key": apiKey },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    const status = response.status;
    // Provide actionable error messages for common Veo API issues
    if (status === 403 || status === 400) {
      if (/billing.*not.*enabled|billing account|project.*not.*enabled/i.test(text)) {
        throw new Error("Veo API requires a Google Cloud project with billing enabled. Free tier API keys from Google AI Studio do not have access to Veo models. Please enable billing on your Google Cloud project or use a Vertex AI endpoint.");
      }
      if (/quota|RESOURCE_EXHAUSTED|rate limit/i.test(text)) {
        throw new Error("Veo API quota exceeded. Please check your Google Cloud quota limits or wait before retrying.");
      }
      if (/model.*not.*found|not.*supported|PERMISSION_DENIED/i.test(text)) {
        throw new Error("Veo model not available for this API key. Veo 3.1 Fast requires a paid Google Cloud project with the Vertex AI API enabled.");
      }
    }
    throw new Error(`Gemini media API error ${status}: ${text.slice(0, 300)}`);
  }
  return (await response.json()) as unknown;
}

/** Wall-clock cap for each individual HTTP call (the poll loop has its own). */
const REQUEST_TIMEOUT_MS = 30_000;

// ─── Minimal response shapes (narrowed defensively, no `any`) ────────────────

interface InlineData {
  data?: string;
  mimeType?: string;
}

interface GeminiPart {
  inlineData?: InlineData;
}

interface GeminiImageResponse {
  candidates?: Array<{
    content?: { parts?: GeminiPart[] };
  }>;
}

interface GeminiOperationResponse {
  done?: boolean;
  error?: { message?: string } | string;
  response?: unknown;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function readInlineData(node: unknown): { base64: string; mimeType: string } | null {
  const record = asRecord(node);
  if (!record) return null;
  const video = asRecord(record.video) ?? record;
  const inline = asRecord(video.inlineData);
  if (!inline || typeof inline.data !== "string" || inline.data.length === 0) return null;
  const mimeType = typeof inline.mimeType === "string" ? inline.mimeType : "video/mp4";
  return { base64: inline.data, mimeType };
}

// ─── Image gateway ───────────────────────────────────────────────────────────

export class GeminiImageGateway implements ImageGateway {
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(options: GeminiMediaGatewayOptions = {}) {
    this.apiKey = requireApiKey(options.apiKey);
    this.baseUrl = resolveBaseUrl(options.baseUrl);
  }

  async generate(prompt: string, options?: ImageOptions): Promise<ImageResponse> {
    const model = options?.model ?? DEFAULT_IMAGE_MODEL;
    const url = `${this.baseUrl}/v1beta/models/${model}:generateContent`;

    const parts: Array<Record<string, unknown>> = [{ text: prompt }];
    if (options?.referenceImage) {
      parts.push({
        inline_data: {
          mime_type: options.referenceImage.mimeType,
          data: options.referenceImage.data,
        },
      });
    }

    const body = {
      contents: [{ parts }],
      generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
    };

    const raw = await postJson(url, this.apiKey, body);
    const parsed = raw as GeminiImageResponse;
    const partsOut = parsed.candidates?.[0]?.content?.parts ?? [];
    for (const part of partsOut) {
      const inline = part.inlineData;
      if (inline?.data && inline.mimeType) {
        // The gateway returns no hosted url — the caller stores the bytes and
        // serves the file itself. A data-URI keeps the existing interface.
        return {
          url: `data:${inline.mimeType};base64,${inline.data}`,
          contentType: inline.mimeType,
          metadata: { model },
        };
      }
    }
    throw new Error("Image generation returned no image");
  }
}

// ─── Video gateway ───────────────────────────────────────────────────────────

interface VideoOperationStartResponse {
  name?: string;
}

export class GeminiVideoGateway implements VideoGateway {
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(options: GeminiMediaGatewayOptions = {}) {
    this.apiKey = requireApiKey(options.apiKey);
    this.baseUrl = resolveBaseUrl(options.baseUrl);
  }

  async generate(prompt: string, options?: VideoOptions): Promise<VideoResponse> {
    const model = options?.model ?? DEFAULT_VIDEO_MODEL;
    const url = `${this.baseUrl}/v1beta/models/${model}:predictLongRunning`;

    const parameters: Record<string, unknown> = {
      aspectRatio: options?.aspectRatio ?? "16:9",
    };
    if (options?.durationSeconds !== undefined) {
      parameters.durationSeconds = options.durationSeconds;
    }

    const body = {
      instances: [{ prompt }],
      parameters,
    };

    const raw = await postJson(url, this.apiKey, body);
    const parsed = raw as VideoOperationStartResponse;
    if (!parsed.name) {
      throw new Error("Video generation did not return an operation name");
    }
    // Veo has no hosted url — bytes come back through polling; the operation
    // name is the only meaningful piece of the start response.
    return {
      metadata: { operationName: parsed.name, model },
    };
  }
}

// ─── Long-running operation polling ──────────────────────────────────────────

export interface PollVideoOperationOptions {
  /** Hard wall-clock cap for the whole poll loop (default 10 minutes). */
  timeoutMs?: number;
  /** Delay between polls (default 10 seconds). */
  intervalMs?: number;
  apiKey?: string;
  baseUrl?: string;
}

export interface PollVideoOperationResult {
  base64: string;
  mimeType: string;
}

function operationError(error: unknown): string {
  if (typeof error === "string") return error;
  const record = asRecord(error);
  if (record && typeof record.message === "string") {
    const msg = record.message;
    // Provide clearer error messages for common Veo API issues
    if (/billing.*not.*enabled|billing account|project.*not.*enabled/i.test(msg)) {
      return "Veo API requires a Google Cloud project with billing enabled. Free tier API keys from Google AI Studio do not have access to Veo models. Please enable billing on your Google Cloud project or use a Vertex AI endpoint.";
    }
    if (/quota|RESOURCE_EXHAUSTED|rate limit/i.test(msg)) {
      return "Veo API quota exceeded. Please check your Google Cloud quota limits or wait before retrying.";
    }
    if (/model.*not.*found|not.*supported|PERMISSION_DENIED/i.test(msg)) {
      return "Veo model not available for this API key. Veo 3.1 Fast requires a paid Google Cloud project with the Vertex AI API enabled.";
    }
    return msg;
  }
  return "Video generation failed";
}

/**
 * Drains a Veo long-running operation into inline video bytes. Handles both
 * documented response shapes defensively (generateVideoResponse.generatedSamples
 * and generatedVideos) and falls back to fetching a downloadableFile uri with
 * the API key when the operation returns a link instead of inline data.
 */
export async function pollVideoOperation(
  operationName: string,
  options: PollVideoOperationOptions = {},
): Promise<PollVideoOperationResult> {
  const apiKey = requireApiKey(options.apiKey);
  const baseUrl = resolveBaseUrl(options.baseUrl);
  // Default to 30 minutes to match Veo's max generation time on free/slow tiers
  // and the frontend's PENDING_TIMEOUT_MS.
  const timeoutMs = options.timeoutMs ?? 30 * 60 * 1000;
  const intervalMs = options.intervalMs ?? 10000;
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const raw = await getJson(
      `${baseUrl}/v1beta/${operationName}`,
      apiKey,
    );
    const operation = raw as GeminiOperationResponse;

    if (operation.error) {
      throw new Error(operationError(operation.error));
    }

    if (operation.done) {
      const response = asRecord(operation.response);
      const inline = extractVideoInline(operation.response);
      if (inline) return inline;
      if (response) {
        const fetched = await fetchDownloadableFile(response, apiKey);
        if (fetched) return fetched;
      }
      throw new Error("Video operation completed without a video payload");
    }

    if (Date.now() + intervalMs > deadline) {
      throw new Error(
        "Video generation timed out after 30 minutes. This usually means the Veo API is taking longer than expected. " +
        "Common causes: free tier API key (Veo requires billing-enabled Google Cloud project), " +
        "quota exhaustion, or high demand. Check server logs for the underlying API error."
      );
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/** Tries both documented inline-data locations in the operation response. */
function extractVideoInline(node: unknown): { base64: string; mimeType: string } | null {
  const response = asRecord(node);
  if (!response) return null;

  const generateVideoResponse = asRecord(response.generateVideoResponse);
  if (generateVideoResponse) {
    const samples = generateVideoResponse.generatedSamples;
    if (Array.isArray(samples) && samples.length > 0) {
      const inline = readInlineData(samples[0]);
      if (inline) return inline;
    }
  }

  const generatedVideos = response.generatedVideos;
  if (Array.isArray(generatedVideos) && generatedVideos.length > 0) {
    const inline = readInlineData(generatedVideos[0]);
    if (inline) return inline;
  }

  return null;
}

/** Last resort: an operation that returns a downloadable uri instead of bytes. */
async function fetchDownloadableFile(
  response: Record<string, unknown>,
  apiKey: string,
): Promise<{ base64: string; mimeType: string } | null> {
  const candidates: unknown[] = [
    response.downloadableFile,
    response.uri,
  ];
  for (const candidate of candidates) {
    const record = asRecord(candidate);
    const uri =
      (record && typeof record.uri === "string" && record.uri) ||
      (typeof candidate === "string" ? candidate : null);
    if (!uri) continue;
    const fileResponse = await fetch(uri, {
      headers: { "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!fileResponse.ok) continue;
    const buffer = Buffer.from(await fileResponse.arrayBuffer());
    if (buffer.length === 0) continue;
    return {
      base64: buffer.toString("base64"),
      mimeType: fileResponse.headers.get("content-type")?.split(";")[0] ?? "video/mp4",
    };
  }
  return null;
}
