// ─── Image provider registry ─────────────────────────────────────────────────
// Two free ways to generate images in the Image Studio:
//   1. Gemini (Nano Banana free tier)            —— GEMINI_API_KEY
//   2. Pollinations.ai (FLUX.1 Schnell)          —— POLLINATIONS_API_KEY
// Routes/UI use the registry to resolve a gateway + config health instead of
// wiring a specific provider class.

import { DEFAULT_IMAGE_MODEL, GeminiImageGateway } from "./gemini-media";
import {
  DEFAULT_POLLINATIONS_IMAGE_MODEL,
  PollinationsImageGateway,
} from "./pollinations-image";
import type { ImageGateway } from "./types";

export const IMAGE_PROVIDERS = ["gemini", "pollinations"] as const;
export type ImageProviderName = (typeof IMAGE_PROVIDERS)[number];

export const DEFAULT_IMAGE_PROVIDER: ImageProviderName = "gemini";

/** Default model per provider (used for metering + meta when none is sent). */
export const DEFAULT_IMAGE_MODELS: Record<ImageProviderName, string> = {
  gemini: DEFAULT_IMAGE_MODEL,
  pollinations: DEFAULT_POLLINATIONS_IMAGE_MODEL,
};

/** Env var a provider needs a key from (both image providers require keys). */
export const IMAGE_PROVIDER_KEY_ENVS: Record<ImageProviderName, string> = {
  gemini: "GEMINI_API_KEY",
  pollinations: "POLLINATIONS_API_KEY",
};

export interface ImageGatewayRegistryOptions {
  /** Provider to use (defaults to the request-level default, "gemini"). */
  provider?: ImageProviderName;
  /** Optional model id override. Falls back to the provider's default. */
  model?: string;
  /** API key override. Defaults to the provider's env key. */
  apiKey?: string;
}

/** True when the provider is usable (its key is configured). */
export function hasImageProviderConfigured(
  provider: ImageProviderName,
): boolean {
  return Boolean(process.env[IMAGE_PROVIDER_KEY_ENVS[provider]]?.trim());
}

/** The env var to set (for UI/route error hints). */
export function imageProviderKeyEnv(provider: ImageProviderName): string {
  return IMAGE_PROVIDER_KEY_ENVS[provider];
}

/**
 * Resolves an `ImageGateway` for a provider. Throws a clear error when the
 * provider needs a key that isn't configured (call `hasImageProviderConfigured`
 * first for a graceful check).
 */
export function getImageGateway(
  config: ImageGatewayRegistryOptions = {},
): ImageGateway {
  const provider = config.provider ?? DEFAULT_IMAGE_PROVIDER;

  if (provider === "pollinations") {
    const apiKey = config.apiKey ?? process.env.POLLINATIONS_API_KEY;
    if (!apiKey?.trim()) {
      throw new Error(
        "POLLINATIONS_API_KEY is not set. Add it to your environment to use the Pollinations image provider.",
      );
    }
    return new PollinationsImageGateway({ apiKey });
  }

  // gemini (default)
  const apiKey = config.apiKey ?? process.env.GEMINI_API_KEY;
  if (!apiKey?.trim()) {
    throw new Error(
      "GEMINI_API_KEY is not set. Add it to your environment to use the Gemini image provider.",
    );
  }
  return new GeminiImageGateway({ apiKey });
}
