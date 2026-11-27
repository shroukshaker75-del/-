import { readFile } from "node:fs/promises";
import type { SocialPlatform } from "@ai-marketing-os/domain";
import type {
  AnalyticsQuery,
  PlatformAdapter,
  PublishError,
  PublishInput,
  PublishResult,
} from "./types";

// ─── Phase 2: X (Twitter) API v2 provider ─────────────────────────────────────
// Text-first posts via POST /2/tweets { text, media? }. Media path:
//   1. resolve bytes (local file preferred, else remote URL)
//   2. POST multipart to /1.1/media/upload.json → media_id_string
//   3. POST /2/tweets { text, media: { media_ids } }
//
// Before real tokens are present the adapter returns CREDENTIALS_MISSING —
// honest, no fake completions. apiBase/uploadBase overrides exist for tests.

const X_API_BASE = "https://api.twitter.com/2";
const X_UPLOAD_BASE = "https://upload.twitter.com/1.1";

interface XProviderOptions {
  /** Override v2 base for tests / staging. */
  apiBase?: string;
  /** Override v1.1 upload base for tests / staging. */
  uploadBase?: string;
}

class XUpstreamError extends Error {
  readonly status: number;
  readonly payload: string;
  constructor(payload: string, status: number) {
    super(`X upstream ${status}: ${payload.slice(0, 200)}`);
    this.name = "XUpstreamError";
    this.payload = payload;
    this.status = status;
  }
}

export function createXProvider(options: XProviderOptions = {}): PlatformAdapter {
  const apiBase = options.apiBase ?? X_API_BASE;
  const uploadBase = options.uploadBase ?? X_UPLOAD_BASE;

  return {
    platform: "X" as SocialPlatform,

    async publish(input: PublishInput): Promise<PublishResult> {
      const token = input.accessToken?.trim();
      if (!token) {
        return fail({
          code: "CREDENTIALS_MISSING",
          message: "No X access token on this account — connect it before publishing.",
          retryable: false,
        });
      }

      const { text, truncated } = buildText(input);
      if (!text) {
        return fail({
          code: "MEDIA_INVALID",
          message: "Nothing to post — caption, hashtags, and CTA are all empty.",
          retryable: false,
        });
      }

      try {
        // Optional media: upload first, then attach the media_id.
        let mediaIds: string[] | undefined;
        if (input.media.url || input.media.filePath) {
          const media = await resolveMediaBytes(input);
          if (!media.ok) return media.result;
          const mediaId = await uploadMedia(uploadBase, token, media.bytes, media.mimeType);
          if (mediaId) mediaIds = [mediaId];
        }

        const body: Record<string, unknown> = { text };
        if (mediaIds) body.media = { media_ids: mediaIds };

        const response = await fetch(`${apiBase}/tweets`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(20_000),
        });
        const payload = await response.text();
        if (!response.ok) {
          throw new XUpstreamError(payload || `HTTP ${response.status}`, response.status);
        }
        const parsed = JSON.parse(payload) as { data?: { id?: string } };
        const id = parsed.data?.id;
        if (!id) {
          return fail({
            code: "PROVIDER_REJECTED",
            message: "X accepted the request but returned no tweet id.",
            retryable: false,
          });
        }
        return {
          ok: true,
          externalPostId: id,
          ...(truncated ? { note: "Text truncated to 280 characters for X." } : {}),
        };
      } catch (error) {
        return mapError(error);
      }
    },

    async getAnalytics(query: AnalyticsQuery): Promise<Record<string, unknown> | null> {
      const token = query.accessToken?.trim();
      if (!token) return null;
      try {
        const response = await fetch(
          `${apiBase}/tweets/${encodeURIComponent(query.externalPostId)}?tweet.fields=public_metrics,created_at`,
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(20_000),
          },
        );
        if (!response.ok) return null;
        const parsed = (await response.json()) as {
          data?: { public_metrics?: Record<string, unknown>; created_at?: string };
        };
        if (!parsed.data) return null;
        return { ...parsed.data.public_metrics, fetchedAt: new Date().toISOString() };
      } catch {
        return null;
      }
    },
  };
}

async function resolveMediaBytes(
  input: PublishInput,
): Promise<{ ok: true; bytes: Uint8Array; mimeType: string } | { ok: false; result: PublishResult }> {
  const failResult = (error: PublishError): { ok: false; result: PublishResult } => ({
    ok: false,
    result: { ok: false, error },
  });
  try {
    if (input.media.filePath) {
      const buffer = await readFile(input.media.filePath);
      return {
        ok: true,
        bytes: new Uint8Array(buffer),
        mimeType: input.media.mimeType ?? "image/jpeg",
      };
    }
    if (input.media.url) {
      const res = await fetch(input.media.url, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) {
        return failResult({
          code: "MEDIA_UNAVAILABLE",
          message: `Media URL returned HTTP ${res.status}.`,
          retryable: true,
        });
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      return { ok: true, bytes, mimeType: input.media.mimeType ?? "image/jpeg" };
    }
    return failResult({
      code: "MEDIA_UNAVAILABLE",
      message: "No media file or URL attached to the publish target.",
      retryable: false,
    });
  } catch {
    return failResult({
      code: "MEDIA_UNAVAILABLE",
      message: "Could not load the media for X upload.",
      retryable: true,
    });
  }
}

async function uploadMedia(
  uploadBase: string,
  token: string,
  bytes: Uint8Array,
  mimeType: string,
): Promise<string | null> {
  const category = mimeType.startsWith("video") ? "tweet_video" : "tweet_image";
  const form = new FormData();
  // Blob/File lib types are DOM-only; the worker tsconfig targets ES2022 without
  // DOM, so reach the Node 18+ runtime Blob through globalThis (typed as any).
  const BlobCtor = (globalThis as unknown as { Blob: new (parts: unknown[], opts?: { type?: string }) => unknown }).Blob;
  form.append("media", new BlobCtor([Buffer.from(bytes)], { type: mimeType }) as unknown as string, "media");
  form.append("media_category", category);
  const response = await fetch(`${uploadBase}/media/upload.json`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
    signal: AbortSignal.timeout(60_000),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new XUpstreamError(text || `HTTP ${response.status}`, response.status);
  }
  try {
    const parsed = JSON.parse(text) as { media_id_string?: string; media_id?: number };
    return parsed.media_id_string ?? (parsed.media_id != null ? String(parsed.media_id) : null);
  } catch {
    throw new XUpstreamError(text.slice(0, 300) || "invalid JSON", response.status);
  }
}

function buildText(input: PublishInput): { text: string; truncated: boolean } {
  const parts: string[] = [input.caption];
  if (input.hashtags?.length) {
    parts.push(input.hashtags.map((t) => (t.startsWith("#") ? t : `#${t}`)).join(" "));
  }
  if (input.cta) parts.push(input.cta);
  const full = parts.filter((p) => p.trim().length > 0).join("\n\n");
  if (full.length <= 280) return { text: full, truncated: false };
  return { text: `${full.slice(0, 277)}...`, truncated: true };
}

function mapError(error: unknown): PublishResult {
  const payload = error instanceof XUpstreamError ? error.payload : String(error);
  const status = error instanceof XUpstreamError ? error.status : 0;
  if (/401|403|unauthorized|invalid.*token|token.*expired/i.test(payload)) {
    return fail({
      code: "CREDENTIALS_MISSING",
      message: `X rejected credentials or token expired: ${payload.slice(0, 300)}`,
      retryable: false,
    });
  }
  if (/429|rate limit|too many requests/i.test(payload)) {
    return fail({
      code: "RATE_LIMITED",
      message: `X rate-limited the request: ${payload.slice(0, 300)}`,
      retryable: true,
    });
  }
  if (status === 0 || /timeout|network|econn|abort/i.test(payload)) {
    return fail({
      code: "TRANSIENT",
      message: `X network/timeout error: ${payload.slice(0, 300)}`,
      retryable: true,
    });
  }
  return fail({
    code: "PROVIDER_REJECTED",
    message: `X publish failed: ${payload.slice(0, 300)}`,
    retryable: status >= 500 && status < 600,
  });
}

function fail(error: PublishError): PublishResult {
  return { ok: false, error };
}
