// ─── Pollinations.ai image gateway ──────────────────────────────────────────
// Pollinations is a free text-to-image API. Generation is gated behind
// gen.pollinations.ai and requires an API key (pk_/sk_ from Pollinations),
// sent as an Authorization: Bearer <key> header (or a ?key= query param).
// Text-to-image uses GET /image/{prompt}; with a reference image the gateway
// switches to the OpenAI-compatible POST /v1/images/edits (multipart upload —
// works with local files, no public URL required) so product photos can be
// edited in place. Both paths return bytes the caller persists locally.

import type { ImageGateway, ImageOptions, ImageResponse } from "./types";

/** Default image model (FLUX.1 Schnell — see gen.pollinations.ai/image/models). */
export const DEFAULT_POLLINATIONS_IMAGE_MODEL =
  "black-forest-labs/flux.1-schnell";

/** Pollinations generation endpoint (key required since 2026). */
export const POLLINATIONS_IMAGE_BASE_URL =
  process.env.POLLINATIONS_IMAGE_BASE_URL?.trim() ||
  "https://gen.pollinations.ai";

/** Pollinations is free but not instant — give it room to render. */
const REQUEST_TIMEOUT_MS = 120_000;

export interface PollinationsImageGatewayOptions {
  apiKey?: string;
  baseUrl?: string;
}

/** Splits "1024x1024" into { width, height } (undefined sizes are omitted). */
function parseSize(size: string | undefined): {
  width?: number;
  height?: number;
} {
  if (!size) return {};
  const match = /^(\d{2,5})[xX](\d{2,5})$/.exec(size.trim());
  if (!match) return {};
  return { width: Number(match[1]), height: Number(match[2]) };
}

/** File extension + boundary name for a reference upload (png/webp/jpg). */
function extensionForMime(mimeType: string): string {
  if (mimeType === "image/png") return "png";
  if (mimeType === "image/webp") return "webp";
  return "jpg";
}

export class PollinationsImageGateway implements ImageGateway {
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(options: PollinationsImageGatewayOptions = {}) {
    const apiKey = options.apiKey ?? process.env.POLLINATIONS_API_KEY;
    if (!apiKey?.trim()) {
      throw new Error(
        "POLLINATIONS_API_KEY is not set. Add it to your environment to use the Pollinations image provider.",
      );
    }
    this.apiKey = apiKey.trim();
    this.baseUrl = options.baseUrl ?? POLLINATIONS_IMAGE_BASE_URL;
  }

  async generate(
    prompt: string,
    options?: ImageOptions,
  ): Promise<ImageResponse> {
    const model = options?.model ?? DEFAULT_POLLINATIONS_IMAGE_MODEL;
    const { width, height } = parseSize(options?.size);

    if (options?.referenceImage?.data) {
      return this.generateFromReference(prompt, model, options, width, height);
    }

    return this.generateFromPrompt(prompt, model, width, height);
  }

  /** Text-to-image: GET /image/{prompt} returns rendered bytes. */
  private async generateFromPrompt(
    prompt: string,
    model: string,
    width?: number,
    height?: number,
  ): Promise<ImageResponse> {
    const params = new URLSearchParams({ model });
    if (width) params.set("width", String(width));
    if (height) params.set("height", String(height));

    const url = `${this.baseUrl}/image/${encodeURIComponent(prompt)}?${params.toString()}`;
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${this.apiKey}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(
        `Pollinations image API error ${response.status}: ${text.slice(0, 300)}`,
      );
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length === 0) {
      throw new Error("Pollinations image generation returned empty bytes");
    }

    const contentType =
      response.headers.get("content-type")?.split(";")[0] ?? "image/jpeg";
    return {
      url: `data:${contentType};base64,${buffer.toString("base64")}`,
      contentType,
      width,
      height,
      metadata: { model, provider: "pollinations" },
    };
  }

  /**
   * Image-to-image: POST /v1/images/edits with the reference photo attached
   * (multipart). Fast local product shots for models that support edits.
   */
  private async generateFromReference(
    prompt: string,
    model: string,
    options: ImageOptions,
    width?: number,
    height?: number,
  ): Promise<ImageResponse> {
    const reference = options.referenceImage;
    const bytes = Buffer.from(reference!.data, "base64");
    if (bytes.length === 0) {
      throw new Error(
        "Pollinations image-to-image received empty reference bytes",
      );
    }

    const form = new FormData();
    form.append(
      "image",
      new Blob([bytes], { type: reference!.mimeType }),
      `reference.${extensionForMime(reference!.mimeType)}`,
    );
    form.append("prompt", prompt);
    form.append("model", model);
    form.append(
      "size",
      /^\d{2,5}[xX]\d{2,5}$/.test(options.size ?? "")
        ? options.size!.toLowerCase()
        : "1024x1024",
    );

    const response = await fetch(`${this.baseUrl}/v1/images/edits`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    const body = (await response.json().catch(() => null)) as {
      data?: Array<{ b64_json?: string }>;
      error?: { message?: string } | string;
    } | null;

    if (!response.ok || !body?.data?.[0]?.b64_json) {
      const errorField = body?.error;
      const message =
        typeof errorField === "string"
          ? errorField
          : typeof errorField === "object" &&
              errorField !== null &&
              typeof errorField.message === "string"
            ? errorField.message
            : "";
      throw new Error(
        `Pollinations image edit API error ${response.status}${message ? `: ${message.slice(0, 300)}` : ""}`,
      );
    }

    return {
      url: `data:image/png;base64,${body.data[0].b64_json}`,
      contentType: "image/png",
      width,
      height,
      metadata: {
        model,
        provider: "pollinations",
        mode: "image-to-image",
      },
    };
  }
}
