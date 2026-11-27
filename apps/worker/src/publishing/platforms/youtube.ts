import type { SocialPlatform } from "@ai-marketing-os/domain";
import type {
  AnalyticsQuery,
  PlatformAdapter,
  PublishError,
  PublishInput,
  PublishResult,
} from "./types";

// ─── Feature: YouTube Data API v3 provider ───────────────────────────────────
// Channel uploads via the resumable-upload flow:
//   1. POST /upload/youtube/v3/videos?uploadType=resumable&part=snippet,status
//      → session URI + video id
//   2. PUT  session URI with the raw media bytes
//   3. Poll  /youtube/v3/videos?part=statistics for analytics
//
// Auth: the adapter-persistent access token (SocialAccount.token) with an
// oauth token-refresh contract identical to the other providers. Before real
// tokens are present the adapter returns CREDENTIALS_MISSING — honest, no
// fake completions.

const YOUTUBE_API_BASE = "https://www.googleapis.com/youtube/v3";
const YOUTUBE_UPLOAD_BASE = "https://www.googleapis.com/upload/youtube/v3";

interface YouTubeProviderOptions {
  apiBase?: string;
  uploadBase?: string;
}

class YouTubeUpstreamError extends Error {
  readonly status: number;
  readonly payload: string;
  constructor(payload: string, status: number) {
    super(`YouTube upstream ${status}: ${payload.slice(0, 200)}`);
    this.name = "YouTubeUpstreamError";
    this.payload = payload;
    this.status = status;
  }
}

async function readErrorPayload(response: Response): Promise<string> {
  const text = await response.text();
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string } };
    return parsed.error?.message ?? text;
  } catch {
    return text || `HTTP ${response.status}`;
  }
}

export function createYouTubeProvider(options: YouTubeProviderOptions = {}): PlatformAdapter {
  const apiBase = options.apiBase ?? YOUTUBE_API_BASE;
  const uploadBase = options.uploadBase ?? YOUTUBE_UPLOAD_BASE;
  const platform: SocialPlatform = "YOUTUBE";

  return {
    platform,

    async publish(input: PublishInput): Promise<PublishResult> {
      const token = input.accessToken?.trim();
      if (!token) {
        return fail({
          code: "CREDENTIALS_MISSING",
          message: "YouTube account has no access token — connect the channel first.",
          retryable: false,
        });
      }

      // Media: prefer a local file, fall back to a URL the API can fetch.
      let bytes: Uint8Array | null = null;
      let mimeType = input.media.mimeType ?? "video/mp4";
      if (input.media.filePath) {
        const fs = await import("fs/promises");
        try {
          const buffer = await fs.readFile(input.media.filePath);
          bytes = new Uint8Array(buffer);
        } catch {
          return fail({
            code: "MEDIA_UNAVAILABLE",
            message: `Could not read media file at ${input.media.filePath}.`,
            retryable: false,
          });
        }
      } else if (input.media.url) {
        try {
          const res = await fetch(input.media.url);
          if (!res.ok) {
            return fail({
              code: "MEDIA_UNAVAILABLE",
              message: `Media URL returned HTTP ${res.status}.`,
              retryable: true,
            });
          }
          mimeType = res.headers.get("content-type") ?? mimeType;
          bytes = new Uint8Array(await res.arrayBuffer());
        } catch {
          return fail({
            code: "MEDIA_UNAVAILABLE",
            message: "Could not download the remote media URL.",
            retryable: true,
          });
        }
      } else {
        return fail({
          code: "MEDIA_UNAVAILABLE",
          message: "No media file or URL attached to the publish target.",
          retryable: false,
        });
      }

      // Title = caption first line (≤100 chars), description = full copy.
      const copy = buildCopy(input);
      const title = (input.caption.split("\n")[0] || "Untitled").slice(0, 100).trim() || "Untitled";

      try {
        // 1. Start a resumable upload session.
        const metadata = {
          snippet: {
            title,
            description: copy.slice(0, 5000),
            tags: input.hashtags?.map((h) => h.replace(/^#/, "")).slice(0, 30),
            categoryId: "22", // People & Blogs (safe default)
          },
          status: {
            privacyStatus: "public",
            selfDeclaredMadeForKids: false,
          },
        };

        const initResponse = await fetch(
          `${uploadBase}/videos?uploadType=resumable&part=snippet,status`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json; charset=UTF-8",
              "X-Upload-Content-Length": String(bytes.byteLength),
              "X-Upload-Content-Type": mimeType,
            },
            body: JSON.stringify(metadata),
          },
        );
        if (!initResponse.ok) {
          throw new YouTubeUpstreamError(await readErrorPayload(initResponse), initResponse.status);
        }
        const sessionUrl = initResponse.headers.get("location");
        if (!sessionUrl) {
          return fail({
            code: "PROVIDER_REJECTED",
            message: "YouTube did not return a resumable upload session URL.",
            retryable: true,
          });
        }

        // 2. Upload the bytes to the session.
        const uploadResponse = await fetch(sessionUrl, {
          method: "PUT",
          headers: { "Content-Type": mimeType },
          body: bytes,
        });
        if (!uploadResponse.ok) {
          throw new YouTubeUpstreamError(await readErrorPayload(uploadResponse), uploadResponse.status);
        }
        const uploaded = (await uploadResponse.json()) as { id?: string };

        return {
          ok: true,
          externalPostId: uploaded.id,
          note: "Video published to the YouTube channel.",
        };
      } catch (error) {
        return mapError(error);
      }
    },

    async getAnalytics(query: AnalyticsQuery): Promise<Record<string, unknown> | null> {
      const token = query.accessToken?.trim();
      if (!token) return null;
      try {
        const res = await fetch(
          `${apiBase}/videos?part=statistics&id=${encodeURIComponent(query.externalPostId)}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (!res.ok) return null;
        const payload = (await res.json()) as {
          items?: Array<{
            statistics?: {
              viewCount?: string;
              likeCount?: string;
              commentCount?: string;
            };
          }>;
        };
        const stats = payload.items?.[0]?.statistics;
        if (!stats) return null;
        return {
          views: Number(stats.viewCount ?? 0),
          videoViews: Number(stats.viewCount ?? 0),
          likes: Number(stats.likeCount ?? 0),
          comments: Number(stats.commentCount ?? 0),
          fetchedAt: new Date().toISOString(),
        };
      } catch {
        return null;
      }
    },
  };
}

// ─── Error taxonomy ───────────────────────────────────────────────────────────

function isUpstream(error: unknown): error is YouTubeUpstreamError {
  return error instanceof YouTubeUpstreamError;
}

function mapError(error: unknown): PublishResult {
  const payload = isUpstream(error) ? error.payload : String(error);
  const status = isUpstream(error) ? error.status : 0;

  if (/401|403|unauthorized|invalid.*token|token.*expired|refresh_token/i.test(payload)) {
    return fail({
      code: "CREDENTIALS_MISSING",
      message: `YouTube rejected credentials or token expired: ${payload.slice(0, 300)}`,
      retryable: false,
    });
  }
  if (/429|rate limit|quota|exceeded/i.test(payload)) {
    return fail({
      code: "RATE_LIMITED",
      message: `YouTube rate-limited or quota-blocked the request: ${payload.slice(0, 300)}`,
      retryable: true,
    });
  }
  if (/uploadTooLong|invalidVideo|badRequest/i.test(payload)) {
    return fail({
      code: "MEDIA_INVALID",
      message: `YouTube rejected the media: ${payload.slice(0, 300)}`,
      retryable: false,
    });
  }
  if (status === 0 || /timeout|network|econn/i.test(payload)) {
    return fail({
      code: "TRANSIENT",
      message: `YouTube network/timeout error: ${payload.slice(0, 300)}`,
      retryable: true,
    });
  }
  return fail({
    code: "PROVIDER_REJECTED",
    message: `YouTube publish failed: ${payload.slice(0, 300)}`,
    retryable: /5\d\d/.test(payload) || (status >= 500 && status < 600),
  });
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fail(error: PublishError): PublishResult {
  return { ok: false, error };
}

function buildCopy(input: PublishInput): string {
  const parts: string[] = [input.caption];
  if (input.hashtags?.length) {
    parts.push(input.hashtags.map((tag) => (tag.startsWith("#") ? tag : `#${tag}`)).join(" "));
  }
  if (input.cta) parts.push(input.cta);
  return parts.filter(Boolean).join("\n\n");
}
