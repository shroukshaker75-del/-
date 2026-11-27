import type { SocialPlatform } from "@ai-marketing-os/domain";
import type { PlatformAdapter, PublishError } from "./types";
import { createTikTokProvider } from "./tiktok";
import { createMetaFacebookProvider, createMetaInstagramProvider, createMetaThreadsProvider } from "./meta";
import { createLinkedInProvider } from "./linkedin";
import { createYouTubeProvider } from "./youtube";
import { createXProvider } from "./x";
import { createSnapchatProvider } from "./snapchat";

// ─── Feature 21: Platform adapter registry ────────────────────────────────────
// The only place providers are wired in. Adding a platform = a new adapter
// file + one registerAdapter() call here. Publishing, the calendar, and the
// API never import a provider directly.

const registry = new Map<SocialPlatform, PlatformAdapter>();

export function registerAdapter(adapter: PlatformAdapter): void {
  registry.set(adapter.platform, adapter);
}

/**
 * Resolves the adapter for a platform. Missing platform ⇒ typed, non-retryable
 * failure (a misconfigured account shouldn't spin a queue with retries forever).
 */
export function getAdapterForPlatform(
  platform: SocialPlatform,
): PlatformAdapter {
  const adapter = registry.get(platform);
  if (!adapter) {
    const error: PublishError = {
      code: "UNSUPPORTED",
      message: `No publishing adapter registered for platform ${platform}.`,
      retryable: false,
    };
    throw new PublishAdapterError(error, platform);
  }
  return adapter;
}

export function listRegisteredPlatforms(): SocialPlatform[] {
  return [...registry.keys()];
}

export class PublishAdapterError extends Error {
  readonly error: PublishError;
  readonly platform: SocialPlatform;

  constructor(error: PublishError, platform: SocialPlatform) {
    super(error.message);
    this.name = "PublishAdapterError";
    this.error = error;
    this.platform = platform;
  }
}

/** Wire in the built-in providers once at worker startup. */
export function registerBuiltinAdapters(extra?: PlatformAdapter[]): void {
  registerAdapter(createTikTokProvider());
  registerAdapter(createMetaFacebookProvider());
  registerAdapter(createMetaInstagramProvider());
  registerAdapter(createMetaThreadsProvider());
  registerAdapter(createLinkedInProvider());
  registerAdapter(createYouTubeProvider());
  registerAdapter(createXProvider());
  registerAdapter(createSnapchatProvider());
  for (const adapter of extra ?? []) registerAdapter(adapter);
}