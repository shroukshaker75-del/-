import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import type { SocialPlatform } from "@ai-marketing-os/domain";
import type {
  AnalyticsQuery,
  PlatformAdapter,
  PublishError,
  PublishInput,
  PublishResult,
} from "./types";

// ─── Feature 22: Meta Graph API provider (Facebook Pages + Instagram) ─────────
// One file, two platform registrations. The shared client handles token auth,
// error taxonomy, and Instagram two-phase media upload (create → publish).
//
// Publishing flows:
//   Facebook Page feed:
//     POST /{page-id}/feed   { message, link?, access_token }
//     POST /{page-id}/photos { source|url, caption, access_token }
//     POST /{page-id}/videos { source|file_url, description, access_token }
//   Instagram media (remote public URL only — the API cannot ingest a local file):
//     POST /{ig-user-id}/media { image_url?, video_url?, caption, access_token }
//     GET  /{creation-id}?fields=status_code   (poll until FINISHED)
//     POST /{ig-user-id}/media_publish { creation_id }
//
// Local files are uploaded via multipart on Facebook; an unreadable file or a
// local-file Instagram post fails with MEDIA_UNAVAILABLE instead of silently
// publishing without the requested media.
//
// Before real tokens are present the adapter returns CREDENTIALS_MISSING —
// honest, no fake completions.

const GRAPH_API_BASE = "https://graph.facebook.com/v19.0";

interface MetaProviderOptions {
  apiBase?: string;
  defaultPageId?: string;
  /** Instagram container polling (overridable for tests). */
  pollIntervalMs?: number;
  maxPollAttempts?: number;
}

// ─── Shared Graph API client ──────────────────────────────────────────────────

class MetaGraphClient {
  readonly base: string;

  constructor(base: string) {
    this.base = base;
  }

  async post<T>(
    path: string,
    token: string,
    body: Record<string, unknown>,
  ): Promise<T> {
    const response = await fetch(`${this.base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, access_token: token }),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new MetaUpstreamError(text || `HTTP ${response.status}`, response.status);
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new MetaUpstreamError(text || "invalid JSON", response.status);
    }
  }

  /**
   * Multipart upload for local media (`source` field). Graph rejects JSON
   * bodies for binary uploads, so local files cannot ride the normal post().
   */
  async postForm<T>(
    path: string,
    token: string,
    fields: Record<string, string | number | boolean>,
    file?: {
      field: string;
      bytes: Uint8Array;
      filename: string;
      contentType: string;
    },
  ): Promise<T> {
    const form = new FormData();
    form.set("access_token", token);
    for (const [key, value] of Object.entries(fields)) {
      form.set(key, String(value));
    }
    if (file) {
      form.set(
        file.field,
        new Blob([file.bytes], { type: file.contentType }),
        file.filename,
      );
    }
    const response = await fetch(`${this.base}${path}`, {
      method: "POST",
      body: form,
    });
    const text = await response.text();
    if (!response.ok) {
      throw new MetaUpstreamError(text || `HTTP ${response.status}`, response.status);
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new MetaUpstreamError(text || "invalid JSON", response.status);
    }
  }

  async get<T>(path: string, token: string): Promise<T> {
    const sep = path.includes("?") ? "&" : "?";
    const response = await fetch(`${this.base}${path}${sep}access_token=${encodeURIComponent(token)}`);
    const text = await response.text();
    if (!response.ok) {
      throw new MetaUpstreamError(text || `HTTP ${response.status}`, response.status);
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new MetaUpstreamError(text || "invalid JSON", response.status);
    }
  }
}

// ─── Facebook adapter ─────────────────────────────────────────────────────────

export function createMetaFacebookProvider(
  options: MetaProviderOptions = {},
): PlatformAdapter {
  const client = new MetaGraphClient(options.apiBase ?? GRAPH_API_BASE);

  return {
    platform: "FACEBOOK" as SocialPlatform,

    async publish(input: PublishInput): Promise<PublishResult> {
      const token = input.accessToken?.trim();
      if (!token) {
        return fail({
          code: "CREDENTIALS_MISSING",
          message: "No Facebook Page access token on this account — connect it before publishing.",
          retryable: false,
        });
      }

      const pageId = input.accountId;
      if (!pageId) {
        return fail({
          code: "CREDENTIALS_MISSING",
          message: "No Facebook Page ID stored on this account.",
          retryable: false,
        });
      }

      const message = buildCopyBlock(input);

      try {
        // Media requested → it MUST be uploaded before any feed post. A local
        // filePath used to fall through to the text-only branch, silently
        // publishing a post with no media.
        const localPath = input.media.filePath?.trim();
        const remoteUrl = input.media.url?.trim();
        if (localPath || remoteUrl) {
          const isVideo = mediaIsVideo(input.media);
          let local: Awaited<ReturnType<typeof readLocalMedia>> | null = null;
          if (localPath) {
            local = await readLocalMedia(input.media);
            if (!local.ok) return local.result;
          }

          if (isVideo) {
            // Single-call publish: POST /{page}/videos with published:true creates
            // the feed post directly and returns the post id.
            //
            // The old two-phase flow (upload with published:false, then /feed with
            // attached_media) is rejected by Graph with "(#10) Application does not
            // have permission for this action" for this app even though the page
            // token carries pages_manage_posts and plain /feed posts succeed —
            // verified 2026-10-26. Do not reintroduce the two-step dance.
            const video = local?.ok
              ? await client.postForm<{ id?: string; post_id?: string }>(
                  `/${pageId}/videos`,
                  token,
                  { description: message, published: "true" },
                  {
                    field: "source",
                    bytes: local.value.bytes,
                    filename: local.value.filename,
                    contentType: local.value.contentType,
                  },
                )
              : await client.post<{ id?: string; post_id?: string }>(
                  `/${pageId}/videos`,
                  token,
                  { file_url: remoteUrl, description: message, published: true },
                );
            const videoId = video.id ?? "";
            if (!videoId) {
              return fail({
                code: "PROVIDER_REJECTED",
                message: "Facebook video upload returned no video_id — nothing was published.",
                retryable: false,
              });
            }
            return { ok: true, externalPostId: video.post_id ?? videoId };
          }

          const photo = local?.ok
            ? await client.postForm<{ id?: string; post_id?: string }>(
                `/${pageId}/photos`,
                token,
                { message, published: "false" },
                {
                  field: "source",
                  bytes: local.value.bytes,
                  filename: local.value.filename,
                  contentType: local.value.contentType,
                },
              )
            : await client.post<{ id?: string; post_id?: string }>(
                `/${pageId}/photos`,
                token,
                { url: remoteUrl, caption: message, published: false },
              );
          const postPhotoId = photo.post_id ?? photo.id ?? "";
          if (!postPhotoId) {
            return fail({
              code: "PROVIDER_REJECTED",
              message: "Facebook uploaded the photo but returned no photo id — nothing was published.",
              retryable: false,
            });
          }
          const feed = await client.post<{ id?: string }>(
            `/${pageId}/feed`,
            token,
            { message, attached_media: [{ media_fbid: postPhotoId }] },
          );
          if (!feed.id) {
            return fail({
              code: "PROVIDER_REJECTED",
              message: "Facebook accepted the photo but the feed post returned no id — the photo is unpublished.",
              retryable: true,
            });
          }
          return { ok: true, externalPostId: feed.id };
        }

        if (input.media.mimeType) {
          // A MIME was supplied but no file/URL: the user asked for media that
          // is not available. Never fall through to a text-only post.
          return fail({
            code: "MEDIA_UNAVAILABLE",
            message:
              `Media (${input.media.mimeType}) was requested but no file or URL was supplied — re-attach the creative, then retry.`,
            retryable: false,
          });
        }

        // Text or link post
        const feed = await client.post<{ id?: string }>(
          `/${pageId}/feed`,
          token,
          { message },
        );
        return { ok: true, externalPostId: feed.id };
      } catch (error) {
        return mapError(error);
      }
    },

    async getAnalytics(query: AnalyticsQuery): Promise<Record<string, unknown> | null> {
      const token = query.accessToken?.trim();
      if (!token) return null;
      try {
        const metrics = await client.get<Record<string, unknown>>(
          `/${query.externalPostId}?fields=insights.metric(post_impressions_unique,post_engaged_users,post_reactions_like_total,post_comments_count,post_shares_count)`,
          token,
        );
        return { ...metrics, fetchedAt: new Date().toISOString() };
      } catch {
        return null;
      }
    },
  };
}

// ─── Instagram adapter ────────────────────────────────────────────────────────

export function createMetaInstagramProvider(
  options: MetaProviderOptions = {},
): PlatformAdapter {
  const client = new MetaGraphClient(options.apiBase ?? GRAPH_API_BASE);

  return {
    platform: "INSTAGRAM" as SocialPlatform,

    async publish(input: PublishInput): Promise<PublishResult> {
      const token = input.accessToken?.trim();
      if (!token) {
        return fail({
          code: "CREDENTIALS_MISSING",
          message: "No Instagram access token on this account — connect it before publishing.",
          retryable: false,
        });
      }

      const igUserId = input.accountId;
      if (!igUserId) {
        return fail({
          code: "CREDENTIALS_MISSING",
          message: "No Instagram user ID stored on this account.",
          retryable: false,
        });
      }

      const caption = buildCopyBlock(input);
      const localPath = input.media.filePath?.trim();
      const remoteUrl = input.media.url?.trim();

      try {
        if (localPath) {
          // The Instagram Content Publishing API only accepts public URLs for
          // media; it cannot ingest a worker-local file. Failing here beats
          // silently publishing a text-only post.
          return fail({
            code: "MEDIA_UNAVAILABLE",
            message: `Instagram cannot upload the local file ${localPath} — it needs a publicly reachable image/video URL. Host the media at a public https URL (or re-attach it from the media library with a public URL), then retry.`,
            retryable: false,
          });
        }
        if (!remoteUrl) {
          return fail({
            code: "MEDIA_INVALID",
            message: "Instagram feed posts require an image or video — text-only is not supported.",
            retryable: false,
          });
        }

        // 1. Create container
        const isReel = mediaIsVideo(input.media);
        const container = await client.post<{ id?: string }>(
          `/${igUserId}/media`,
          token,
          isReel
            ? { media_type: "REELS", video_url: remoteUrl, caption }
            : { image_url: remoteUrl, caption },
        );
        const creationId = container.id;
        if (!creationId) {
          return fail({
            code: "PROVIDER_REJECTED",
            message: "Instagram media container created but no creation_id returned.",
            retryable: false,
          });
        }

        // 2. Wait for Meta to finish ingesting the media. Publishing an
        //    unfinished container fails with an opaque "Media not ready".
        const ready = await waitForInstagramContainer(client, token, creationId, {
          intervalMs: options.pollIntervalMs,
          maxAttempts: options.maxPollAttempts,
        });
        if (!ready.ok) return ready.result;

        // 3. Publish container
        const published = await client.post<{ id?: string }>(
          `/${igUserId}/media_publish`,
          token,
          { creation_id: creationId },
        );
        if (!published.id) {
          return fail({
            code: "PROVIDER_REJECTED",
            message: "Instagram published the container but returned no media id — check the account before retrying.",
            retryable: false,
          });
        }

        return {
          ok: true,
          externalPostId: published.id,
          note: "Instagram media published to feed.",
        };
      } catch (error) {
        return mapError(error);
      }
    },

    async getAnalytics(query: AnalyticsQuery): Promise<Record<string, unknown> | null> {
      const token = query.accessToken?.trim();
      if (!token) return null;
      try {
        const metrics = await client.get<Record<string, unknown>>(
          `/${query.externalPostId}?fields=insights.metric(impressions,reach,engagement,likes,comments,saves)`,
          token,
        );
        return { ...metrics, fetchedAt: new Date().toISOString() };
      } catch {
        return null;
      }
    },
  };
}

// ─── Threads adapter ──────────────────────────────────────────────────────────
// Threads uses the same Media Container API shape as Instagram:
//   POST /{threads-user-id}/threads        { text?, image_url?, video_url?, media_type? }
//   POST /{threads-user-id}/threads_publish { creation_id }
// Text threads work without media; image/video threads need a media container.

export function createMetaThreadsProvider(
  options: MetaProviderOptions = {},
): PlatformAdapter {
  const client = new MetaGraphClient(options.apiBase ?? GRAPH_API_BASE);

  return {
    platform: "THREADS" as SocialPlatform,

    async publish(input: PublishInput): Promise<PublishResult> {
      const token = input.accessToken?.trim();
      if (!token) {
        return fail({
          code: "CREDENTIALS_MISSING",
          message: "No Threads access token on this account — connect it before publishing.",
          retryable: false,
        });
      }

      const threadsUserId = input.accountId;
      if (!threadsUserId) {
        return fail({
          code: "CREDENTIALS_MISSING",
          message: "No Threads user ID stored on this account.",
          retryable: false,
        });
      }

      const text = buildCopyBlock(input);

      try {
        const containerBody: Record<string, unknown> = { text };
        const mediaUrl = input.media.url;
        const hasMedia = mediaUrl || input.media.filePath;
        if (!hasMedia && input.media.mimeType) {
          return fail({
            code: "MEDIA_UNAVAILABLE",
            message:
              `Media (${input.media.mimeType}) was requested but no file or URL was supplied — re-attach the creative, then retry.`,
            retryable: false,
          });
        }
        if (hasMedia) {
          if (!mediaUrl) {
            return fail({
              code: "MEDIA_UNAVAILABLE",
              message: `Threads requires a public media URL — the local file ${input.media.filePath ?? "(unknown)"} is not reachable by Threads. Host it publicly and retry.`,
              retryable: false,
            });
          }
          containerBody.media_type = mediaIsVideo(input.media) ? "VIDEO" : "IMAGE";
          containerBody[mediaIsVideo(input.media) ? "video_url" : "image_url"] = mediaUrl;
        }

        const container = await client.post<{ id?: string }>(
          `/${threadsUserId}/threads`,
          token,
          containerBody,
        );
        const creationId = container.id;
        if (!creationId) {
          return fail({
            code: "PROVIDER_REJECTED",
            message: "Threads container created but no creation_id returned.",
            retryable: false,
          });
        }

        const published = await client.post<{ id?: string }>(
          `/${threadsUserId}/threads_publish`,
          token,
          { creation_id: creationId },
        );

        return {
          ok: true,
          externalPostId: published.id,
          note: hasMedia ? "Thread published with media." : "Text thread published.",
        };
      } catch (error) {
        return mapError(error);
      }
    },

    async getAnalytics(query: AnalyticsQuery): Promise<Record<string, unknown> | null> {
      const token = query.accessToken?.trim();
      if (!token) return null;
      try {
        const metrics = await client.get<Record<string, unknown>>(
          `/${query.externalPostId}?fields=id,text&metric=likes,replies,reposts,quotes`,
          token,
        );
        return { ...metrics, fetchedAt: new Date().toISOString() };
      } catch {
        return null;
      }
    },
  };
}

// ─── Error taxonomy ───────────────────────────────────────────────────────────

class MetaUpstreamError extends Error {
  readonly status: number;
  readonly payload: string;
  constructor(payload: string, status: number) {
    super(`Meta upstream ${status}: ${payload.slice(0, 200)}`);
    this.name = "MetaUpstreamError";
    this.payload = payload;
    this.status = status;
  }
}

function isUpstream(error: unknown): error is MetaUpstreamError {
  return error instanceof MetaUpstreamError;
}

function mapError(error: unknown): PublishResult {
  const payload = isUpstream(error) ? error.payload : String(error);
  const status = isUpstream(error) ? error.status : 0;

  // Facebook error code 190 = invalid/expired OAuth access token. Match the
  // numeric code or explicit token wording ONLY: "OAuthException" on its own
  // also covers code 10 ("Application does not have permission for this
  // action"), and treating that as a dead token flipped the page to
  // DISCONNECTED — after which the scheduler skipped the channel forever.
  const graphCode = isUpstream(error) ? readGraphCode(error.payload) : null;
  if (
    graphCode === 190 ||
    /Invalid OAuth|access token has expired|session has expired|user has not authorized/i.test(payload)
  ) {
    return fail({
      code: "CREDENTIALS_MISSING",
      message: `Meta rejected the access token — it may have expired: ${payload.slice(0, 300)}`,
      retryable: false,
    });
  }
  // Permission/config denials are NOT token failures: keep the account
  // connected so the operator can fix the page role or app permission.
  if (graphCode === 10 || /does not have permission/i.test(payload)) {
    return fail({
      code: "PROVIDER_REJECTED",
      message: `Meta denied this publish (permission, not an expired token — do not reconnect): ${payload.slice(0, 300)}`,
      retryable: false,
    });
  }
  if (/429|rate limit/i.test(payload)) {
    return fail({
      code: "RATE_LIMITED",
      message: `Meta rate-limited the request: ${payload.slice(0, 300)}`,
      retryable: true,
    });
  }
  if (/403|forbidden|unauthorized/i.test(payload)) {
    return fail({
      code: "CREDENTIALS_MISSING",
      message: `Meta rejected credentials or permissions: ${payload.slice(0, 300)}`,
      retryable: false,
    });
  }
  if (status === 0 || /timeout|network|econn/i.test(payload)) {
    return fail({
      code: "TRANSIENT",
      message: `Meta network/timeout error: ${payload.slice(0, 300)}`,
      retryable: true,
    });
  }
  return fail({
    code: "PROVIDER_REJECTED",
    message: `Meta publish failed: ${payload.slice(0, 300)}`,
    retryable: /5\d\d/.test(payload) || (status >= 500 && status < 600),
  });
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fail(error: PublishError): PublishResult {
  return { ok: false, error };
}

/** Pull Graph API's numeric error code out of a JSON error payload. */
function readGraphCode(payload: string): number | null {
  try {
    const parsed = JSON.parse(payload) as { error?: { code?: number } };
    return typeof parsed.error?.code === "number" ? parsed.error.code : null;
  } catch {
    return null;
  }
}

function buildCopyBlock(input: PublishInput): string {
  const parts: string[] = [input.caption];
  if (input.hashtags?.length) {
    parts.push(
      input.hashtags.map((tag) => (tag.startsWith("#") ? tag : `#${tag}`)).join(" "),
    );
  }
  if (input.cta) parts.push(input.cta);
  return parts.filter((part) => part.trim().length > 0).join("\n\n").slice(0, 2200);
}

/** Read a worker-local media file for multipart upload. */
async function readLocalMedia(
  media: PublishInput["media"],
): Promise<
  | {
      ok: true;
      value: { bytes: Uint8Array; filename: string; contentType: string };
    }
  | { ok: false; result: PublishResult }
> {
  const filePath = media.filePath?.trim();
  if (!filePath) {
    return {
      ok: false,
      result: fail({
        code: "MEDIA_UNAVAILABLE",
        message: "No local media file was provided for upload.",
        retryable: false,
      }),
    };
  }
  let bytes: Buffer;
  try {
    bytes = await readFile(filePath);
  } catch {
    return {
      ok: false,
      result: fail({
        code: "MEDIA_UNAVAILABLE",
        message: `Media file ${filePath} could not be read from disk — re-attach it in the media library, then retry.`,
        retryable: false,
      }),
    };
  }
  if (bytes.byteLength === 0) {
    return {
      ok: false,
      result: fail({
        code: "MEDIA_INVALID",
        message: `Media file ${filePath} is empty — replace it before publishing.`,
        retryable: false,
      }),
    };
  }
  const filename = basename(filePath) || "upload.bin";
  return {
    ok: true,
    value: {
      bytes,
      filename,
      contentType: inferContentType(media.mimeType, filename),
    },
  };
}

function inferContentType(
  declared: string | undefined,
  filename: string,
): string {
  const mime = declared?.trim().toLowerCase();
  if (mime && mime !== "application/octet-stream") return mime;
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  const byExt: Record<string, string> = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    gif: "image/gif",
    mp4: "video/mp4",
    mov: "video/quicktime",
    m4v: "video/x-m4v",
    webm: "video/webm",
  };
  return byExt[ext] ?? "application/octet-stream";
}

/** Poll an Instagram media container until Meta finishes ingesting it. */
async function waitForInstagramContainer(
  client: MetaGraphClient,
  token: string,
  creationId: string,
  options: { intervalMs?: number; maxAttempts?: number },
): Promise<{ ok: true } | { ok: false; result: PublishResult }> {
  const attempts = Math.max(1, options.maxAttempts ?? 20);
  const intervalMs = Math.max(0, options.intervalMs ?? 3_000);
  let lastStatus = "IN_PROGRESS";

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const status = await client.get<{
      status_code?: string;
      status?: string;
    }>(`/${creationId}?fields=status_code,status`, token);
    lastStatus = status.status_code ?? status.status ?? lastStatus;

    if (lastStatus === "FINISHED") return { ok: true };
    if (lastStatus === "ERROR" || lastStatus === "EXPIRED") {
      return {
        ok: false,
        result: fail({
          code: "PROVIDER_REJECTED",
          message: `Instagram could not process the media (${lastStatus}): ${status.status ?? "no detail"}. Check the file format and retry.`,
          retryable: false,
        }),
      };
    }
    if (attempt < attempts - 1) await sleep(intervalMs);
  }

  return {
    ok: false,
    result: fail({
      code: "TRANSIENT",
      message: `Instagram is still processing the media (last status ${lastStatus}) — retry in a few minutes.`,
      retryable: true,
    }),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Heuristic: video payloads are declared by MIME type or a video file suffix. */
function mediaIsVideo(media: PublishInput["media"]): boolean {
  const mime = media.mimeType?.toLowerCase() ?? "";
  const path = media.filePath ?? media.url ?? "";
  return (
    (mime.startsWith("video/") && mime.length > 0) ||
    /\.(mp4|mov|m4v|webm|avi)$/i.test(path)
  );
}