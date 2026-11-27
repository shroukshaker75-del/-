import type { SocialPlatform } from "@ai-marketing-os/domain";
import type { AnalyticsQuery, PlatformAdapter, PublishInput, PublishResult } from "./types";

// ─── Phase 2: Snapchat adapter (honest stub) ──────────────────────────────────
// Snapchat's Marketing API is ads-only — there is no organic "post to profile"
// publish endpoint to author content with. Rather than leaving SNAPCHAT with
// no adapter (registry throws UNSUPPORTED / ADAPTER_ERROR), this adapter
// returns a typed, non-retryable UNSUPPORTED result so the worker marks the
// target FAILED honestly and the operator sees why. A missing token still
// surfaces as CREDENTIALS_MISSING first (the DISCONNECTED path).

export function createSnapchatProvider(): PlatformAdapter {
  return {
    platform: "SNAPCHAT" as SocialPlatform,

    async publish(input: PublishInput): Promise<PublishResult> {
      if (!input.accessToken?.trim()) {
        return {
          ok: false,
          error: {
            code: "CREDENTIALS_MISSING",
            message: "No Snapchat access token on this account — connect it before publishing.",
            retryable: false,
          },
        };
      }
      return {
        ok: false,
        error: {
          code: "UNSUPPORTED",
          message:
            "Snapchat has no organic publish API (Marketing API is ads-only) — organic authoring is not supported. Use TikTok / Meta / LinkedIn / X / YouTube for publishing.",
          retryable: false,
        },
      };
    },

    async getAnalytics(_query: AnalyticsQuery): Promise<Record<string, unknown> | null> {
      return null;
    },
  };
}
