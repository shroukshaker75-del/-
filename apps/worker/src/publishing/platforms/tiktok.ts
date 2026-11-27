import { readFile } from "node:fs/promises";
import type {
  AnalyticsQuery,
  PlatformAdapter,
  PublishError,
  PublishInput,
  PublishResult,
} from "./types";

// ─── Feature 21: TikTok provider (Content Posting API v2) ─────────────────────
// Everything TikTok-specific lives in this ONE file: endpoint shapes, the
// upload choreography, the status poll, and the error taxonomy. The rest of
// the app talks to the PlatformAdapter contract.
//
// Real flow (Direct Post, app must hold the video.publish scope):
//   1. POST /post/publish/video/init/       → publish_id + upload_url
//   2. PUT  {upload_url}                    (chunked, Content-Range)
//   3. POST /post/publish/status/fetch/     (poll until PUBLISH_COMPLETE/FAILED)
//
// Draft flow (Upload to inbox, scope video.upload):
//   1. POST /post/publish/inbox/video/init/ → publish_id + upload_url
//   2. PUT  {upload_url}
//   3. Status eventually becomes SEND_TO_USER_INBOX — the creator finishes the
//      post inside TikTok. That is an UPLOAD, not a public post: the adapter
//      reports `publiclyVisible: false` / delivery DRAFT so the worker never
//      marks the target PUBLISHED.
//
// Direct Post currently defaults to SELF_ONLY (the only level an unaudited app
// may use), which is also private. Set TIKTOK_PRIVACY_LEVEL=PUBLIC_TO_EVERYONE
// after the app passes TikTok's Content Posting audit. Only that combination
// (PUBLISH_COMPLETE + public privacy) is reported as a public post.
//
// Pre-audit reality (verified 2026-10-26 against a sandbox app):
//   TIKTOK_POST_MODE=DRAFT → inbox upload works. The creator finishes the post
//     in the TikTok app; no post_info is sent, so the caption is added there.
//   TIKTOK_POST_MODE=DIRECT_POST → 403 unaudited_client_can_only_post_to_private_accounts,
//     with PUBLIC_TO_EVERYONE *and* with SELF_ONLY. A sandbox/unaudited app
//     cannot direct-post at all, private or public.
//
// Public (or any direct) posting unlocks only after the production app passes
// the Content Posting API audit.

const TIKTOK_API_BASE = "https://open.tiktokapis.com/v2";
/** TikTok requires 5–64 MB chunks; the final chunk may be smaller. */
const MAX_CHUNK_BYTES = 5 * 1024 * 1024;
const MAX_MEDIA_BYTES = 4 * 1024 * 1024 * 1024;

interface TikTokProviderOptions {
  /** Override base for tests / staging. */
  apiBase?: string;
  /** Force a specific post mode for all publishes. */
  defaultPostMode?: "DIRECT_POST" | "DRAFT";
  /**
   * Privacy requested for direct posts. Defaults to SELF_ONLY, which is the
   * only level an unaudited app may use — and is NOT public. Set
   * TIKTOK_PRIVACY_LEVEL=PUBLIC_TO_EVERYONE once the app is audited.
   */
  privacyLevel?: string;
}

export function createTikTokProvider(
  options: TikTokProviderOptions = {},
): PlatformAdapter {
  const apiBase = options.apiBase ?? TIKTOK_API_BASE;
  const defaultMode =
    options.defaultPostMode ??
    (process.env.TIKTOK_POST_MODE === "DRAFT" ? "DRAFT" : "DIRECT_POST");
  const privacyLevel =
    options.privacyLevel ??
    // SELF_ONLY is the safe default for an unaudited app. PUBLIC_TO_EVERYONE
    // only works once TikTok's Content Posting audit is approved — check
    // `/v2/post/publish/creator_info/query/` (privacy_level_options) before
    // setting it, or the publish fails at init.
    (process.env.TIKTOK_PRIVACY_LEVEL?.trim() || "SELF_ONLY");
  const publicPrivacy = /^PUBLIC/i.test(privacyLevel);

  return {
    platform: "TIKTOK",

    async publish(input: PublishInput): Promise<PublishResult> {
      const token = input.accessToken?.trim();
      if (!token) {
        return fail({
          code: "CREDENTIALS_MISSING",
          message: "No TikTok access token on this account — connect it before publishing.",
          retryable: false,
        });
      }

      const media = await resolveMediaBytes(input);
      if (!media.ok) return media.result;
      const { bytes } = media.value;
      if (bytes.byteLength === 0) {
        return fail({
          code: "MEDIA_INVALID",
          message: "The media file is empty — TikTok needs a non-empty video.",
          retryable: false,
        });
      }
      if (bytes.byteLength > MAX_MEDIA_BYTES) {
        return fail({
          code: "MEDIA_INVALID",
          message: "The video is larger than TikTok's 4 GB limit.",
          retryable: false,
        });
      }
      const mimeType = input.media.mimeType?.startsWith("video/")
        ? input.media.mimeType
        : "video/mp4";
      if (input.media.mimeType?.startsWith("image/")) {
        return fail({
          code: "UNSUPPORTED",
          message: "TikTok needs a video file; this adapter does not publish photo posts.",
          retryable: false,
        });
      }

      const mode = deriveMode(input, defaultMode);
      const title = buildCopyBlock(input);
      const totalChunks = Math.max(1, Math.ceil(bytes.byteLength / MAX_CHUNK_BYTES));
      const chunkSize = totalChunks === 1 ? bytes.byteLength : MAX_CHUNK_BYTES;

      try {
        // 1. Initialise the posting action. Direct Post and inbox upload use
        //    different endpoints — there is no separate "create post" call.
        const initPath =
          mode === "DRAFT"
            ? "/post/publish/inbox/video/init/"
            : "/post/publish/video/init/";
        const sourceInfo = {
          source: "FILE_UPLOAD",
          video_size: bytes.byteLength,
          chunk_size: chunkSize,
          total_chunk_count: totalChunks,
        };
        const initBody =
          mode === "DRAFT"
            ? { source_info: sourceInfo }
            : {
                post_info: {
                  title,
                  // Pre-audit apps may only use SELF_ONLY. That is a real
                  // upload, but it is NOT a public post — see result mapping.
                  privacy_level: privacyLevel,
                  disable_comment: false,
                  disable_duet: false,
                  disable_stitch: false,
                },
                source_info: sourceInfo,
              };
        const initResp = await json<TikInitResponse>(
          apiFetch(apiBase, initPath, {
            method: "POST",
            headers: accountHeaders(token),
            body: initBody,
          }),
        );
        const publishId = String(initResp.data?.publish_id ?? "");
        const uploadUrl = initResp.data?.upload_url?.trim() ?? "";
        if (!publishId) {
          return fail({
            code: "PROVIDER_REJECTED",
            message: "TikTok init succeeded but no publish_id was returned.",
            retryable: false,
          });
        }
        if (!uploadUrl) {
          return fail({
            code: "PROVIDER_REJECTED",
            message: "TikTok init succeeded but no upload_url was returned.",
            retryable: false,
          });
        }

        // 2. Upload the bytes to the exact upload_url TikTok returned.
        await uploadChunks(uploadUrl, bytes, chunkSize, mimeType);

        // 3. Poll until TikTok finishes processing.
        const status = await pollPublishStatus(apiBase, token, publishId);
        const externalPostId = status.postId ?? publishId;

        if (status.status === "PUBLISH_COMPLETE") {
          if (mode === "DRAFT") {
            return {
              ok: true,
              externalPostId,
              delivery: "DRAFT",
              publiclyVisible: false,
              analytics: { mode, privacyLevel },
              note: "Uploaded to TikTok drafts — not public. Open TikTok to finish and publish it.",
            };
          }
          if (!publicPrivacy) {
            return {
              ok: true,
              externalPostId,
              delivery: "PRIVATE",
              publiclyVisible: false,
              analytics: { mode, privacyLevel },
              note: `TikTok published this as ${privacyLevel} — it is visible only to the account, not to the public.`,
            };
          }
          return {
            ok: true,
            externalPostId,
            delivery: "PUBLIC",
            publiclyVisible: true,
            analytics: { mode, privacyLevel },
          };
        }
        if (status.status === "SEND_TO_USER_INBOX") {
          return {
            ok: true,
            externalPostId,
            delivery: "DRAFT",
            publiclyVisible: false,
            analytics: { mode, privacyLevel },
            note: "Uploaded to the TikTok inbox — not public. Open TikTok to finish and publish the draft.",
          };
        }

        return fail({
          code: "PROVIDER_REJECTED",
          message: `TikTok finished with status ${status.status}: ${status.fail_reason ?? "no reason provided"}`,
          retryable: false,
        });
      } catch (error) {
        return mapError(error);
      }
    },

    async getAnalytics(
      query: AnalyticsQuery,
    ): Promise<Record<string, unknown> | null> {
      // Pre-audit analytics are best-effort: we don't get real stats without
      // the right scopes, so we return a timestamped envelope so the DB
      // records a snapshot was attempted (not fabricated).
      return {
        fetchedAt: new Date().toISOString(),
        externalPostId: query.externalPostId,
      };
    },
  };
}

// ─── TikTok API shape types (narrow — not a full SDK) ─────────────────────────

interface TikInitResponse {
  data?: { publish_id?: string; upload_url?: string };
  publish_id?: string;
  upload_url?: string;
  error?: { code?: string; message?: string };
}

interface TikStatusResponse {
  data?: {
    status?: string;
    fail_reason?: string;
    /** TikTok's actual field name (sic). */
    publicaly_available_post_id?: string[];
  };
  error?: { code?: string; message?: string };
}

// ─── Choreography helpers ─────────────────────────────────────────────────────

function buildCopyBlock(input: PublishInput): string {
  const parts: string[] = [input.caption];
  if (input.hashtags?.length) {
    parts.push(
      input.hashtags
        .map((tag) => (tag.startsWith("#") ? tag : `#${tag}`))
        .join(" "),
    );
  }
  if (input.cta) parts.push(input.cta);
  return parts.filter((part) => part.trim().length > 0).join("\n\n").slice(0, 2200);
}

function deriveMode(
  input: PublishInput,
  fallback: "DIRECT_POST" | "DRAFT",
): "DIRECT_POST" | "DRAFT" {
  const meta = (input.media as Record<string, unknown>)?.mode as string | undefined;
  if (meta === "DRAFT" || meta === "draft") return "DRAFT";
  return fallback;
}

async function uploadChunks(
  uploadUrl: string,
  bytes: Buffer,
  chunkSize: number,
  mimeType: string,
): Promise<void> {
  const total = Math.max(1, Math.ceil(bytes.byteLength / chunkSize));

  for (let i = 0; i < total; i += 1) {
    const start = i * chunkSize;
    const end = Math.min(start + chunkSize, bytes.byteLength);
    const chunk = bytes.subarray(start, end);
    const response = await rawFetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": mimeType,
        "Content-Length": String(chunk.byteLength),
        "Content-Range": `bytes ${start}-${end - 1}/${bytes.byteLength}`,
      },
      body: new Uint8Array(chunk),
    });
    if (!response.ok) {
      const payload = await safeText(response);
      throw new TikTokUpstreamError(
        `Chunk ${i + 1}/${total} failed (${response.status}): ${payload}`,
        response.status,
      );
    }
  }
}

const MAX_POLLS = 30;

async function pollPublishStatus(
  apiBase: string,
  token: string,
  publishId: string,
): Promise<{ status: string; fail_reason?: string; postId?: string }> {
  for (let attempt = 0; attempt < MAX_POLLS; attempt += 1) {
    const response = await json<TikStatusResponse>(
      apiFetch(apiBase, "/post/publish/status/fetch/", {
        method: "POST",
        headers: accountHeaders(token),
        body: { publish_id: publishId },
      }),
    );

    const data = response.data ?? {};
    const status = String(data.status ?? "PROCESSING_UPLOAD");
    const firstPostId = Array.isArray(data.publicaly_available_post_id)
      ? data.publicaly_available_post_id[0]
      : undefined;

    if (status === "PUBLISH_COMPLETE" || status === "SEND_TO_USER_INBOX") {
      return { status, postId: firstPostId, fail_reason: data.fail_reason };
    }
    if (status === "FAILED") {
      return { status, fail_reason: data.fail_reason };
    }
    await sleep(3_000 + attempt * 500);
  }
  throw new TikTokUpstreamError("Publish status poll timed out after 30 attempts", 408);
}

// ─── Media resolution (disk preferred, then remote URL) ───────────────────────

type ResolveResult =
  | { ok: true; value: { bytes: Buffer } }
  | { ok: false; result: PublishResult };

async function resolveMediaBytes(input: PublishInput): Promise<ResolveResult> {
  const filePath = input.media.filePath?.trim();
  if (filePath) {
    try {
      const bytes = await readFile(filePath);
      return { ok: true, value: { bytes } };
    } catch {
      return {
        ok: false,
        result: fail({
          code: "MEDIA_UNAVAILABLE",
          message: `Media file ${filePath} could not be read from disk.`,
          retryable: false,
        }),
      };
    }
  }

  const url = input.media.url?.trim();
  if (url) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return {
        ok: false,
        result: fail({
          code: "MEDIA_UNAVAILABLE",
          message: `Media URL ${url} is not a valid URL.`,
          retryable: false,
        }),
      };
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return {
        ok: false,
        result: fail({
          code: "MEDIA_UNAVAILABLE",
          message: "Media URL must use http or https.",
          retryable: false,
        }),
      };
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
    ) {
      return {
        ok: false,
        result: fail({
          code: "MEDIA_UNAVAILABLE",
          message: "Media URL points to a private address — refused.",
          retryable: false,
        }),
      };
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) {
        return {
          ok: false,
          result: fail({
            code: "MEDIA_UNAVAILABLE",
            message: `Media URL ${url} responded ${response.status}.`,
            retryable: false,
          }),
        };
      }
      const declared = Number(response.headers.get("content-length") ?? 0);
      if (declared > MAX_MEDIA_BYTES) {
        return {
          ok: false,
          result: fail({
            code: "MEDIA_INVALID",
            message: "The remote video is larger than TikTok's 4 GB limit.",
            retryable: false,
          }),
        };
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.byteLength > MAX_MEDIA_BYTES) {
        return {
          ok: false,
          result: fail({
            code: "MEDIA_INVALID",
            message: "The remote video is larger than TikTok's 4 GB limit.",
            retryable: false,
          }),
        };
      }
      return { ok: true, value: { bytes } };
    } catch (error) {
      return {
        ok: false,
        result: fail({
          code: "MEDIA_UNAVAILABLE",
          message:
            error instanceof Error && error.name === "TimeoutError"
              ? "Media URL timed out after 30s."
              : `Media URL ${url} could not be fetched.`,
          retryable: true,
        }),
      };
    }
  }

  return {
    ok: false,
    result: fail({
      code: "MEDIA_UNAVAILABLE",
      message: "No media path or URL was provided to publish.",
      retryable: false,
    }),
  };
}

// ─── Error taxonomy ───────────────────────────────────────────────────────────

function mapError(error: unknown): PublishResult {
  const payload = isUpstream(error) ? error.payload : String(error);
  const status = isUpstream(error) ? error.status : 0;
  const lower = payload.toLowerCase();

  if (
    status === 429 ||
    /rate_limit|rate limit|too_many_requests/i.test(payload)
  ) {
    return fail({
      code: "RATE_LIMITED",
      message: `TikTok rate-limited the request: ${payload.slice(0, 300)}`,
      retryable: true,
    });
  }
  if (
    status === 401 ||
    /access_token_invalid|scope_not_authorized|invalid_scope|unauthorized|token_not_authorized/i.test(
      payload,
    )
  ) {
    return fail({
      code: "CREDENTIALS_MISSING",
      message: `TikTok rejected the connection: ${payload.slice(0, 300)} — reconnect this account with the video.publish scope (or video.upload for drafts).`,
      retryable: false,
    });
  }
  if (status === 403) {
    return fail({
      code: "PROVIDER_REJECTED",
      message: `TikTok refused the post (403): ${payload.slice(0, 300)} — check the app's Content Posting API audit and the account's permissions.`,
      retryable: false,
    });
  }
  if (/invalid.*format|video.*format|picture_size|duration/i.test(payload)) {
    return fail({
      code: "MEDIA_INVALID",
      message: `TikTok rejected the video format: ${payload.slice(0, 300)}`,
      retryable: false,
    });
  }
  if (
    status === 0 ||
    status >= 500 ||
    /timeout|timed out|network|econn|fetch failed/i.test(lower)
  ) {
    return fail({
      code: "TRANSIENT",
      message: `TikTok network/timeout error: ${payload.slice(0, 300)}`,
      retryable: true,
    });
  }
  return fail({
    code: "PROVIDER_REJECTED",
    message: `TikTok publish failed: ${payload.slice(0, 300)}`,
    retryable: false,
  });
}

class TikTokUpstreamError extends Error {
  readonly status: number;
  readonly payload: string;
  constructor(payload: string, status: number) {
    super(`TikTok upstream ${status}: ${payload.slice(0, 200)}`);
    this.name = "TikTokUpstreamError";
    this.payload = payload;
    this.status = status;
  }
}

function isUpstream(error: unknown): error is TikTokUpstreamError {
  return error instanceof TikTokUpstreamError;
}

// ─── Tiny fetch/JSON helpers ──────────────────────────────────────────────────

function fail(error: PublishError): PublishResult {
  return { ok: false, error };
}

function accountHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json; charset=UTF-8",
  };
}

/** Fetch options whose body may be a plain JSON object (looser than RequestInit). */
interface JsonRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
}

async function apiFetch(
  apiBase: string,
  path: string,
  init: JsonRequestOptions,
): Promise<Response> {
  const headers = { Accept: "application/json", ...(init.headers ?? {}) };
  const body =
    typeof init.body === "string" || init.body instanceof Uint8Array
      ? init.body
      : init.body === undefined
        ? undefined
        : JSON.stringify(init.body);

  return rawFetch(`${apiBase}${path}`, {
    ...init,
    headers,
    body,
  });
}

async function rawFetch(url: string, init: RequestInit): Promise<Response> {
  return fetch(url, init);
}

async function json<T>(response: Promise<Response>): Promise<T> {
  const resp = await response;
  const text = await safeText(resp);
  if (!resp.ok) {
    throw new TikTokUpstreamError(text || `HTTP ${resp.status}`, resp.status);
  }
  try {
    const parsed = JSON.parse(text) as T & {
      error?: { code?: string; message?: string };
    };
    const apiError = parsed?.error;
    if (apiError && apiError.code && apiError.code !== "ok") {
      throw new TikTokUpstreamError(
        apiError.message || apiError.code,
        resp.status,
      );
    }
    return parsed;
  } catch (error) {
    if (error instanceof TikTokUpstreamError) throw error;
    throw new TikTokUpstreamError(text || `invalid JSON from TikTok`, resp.status);
  }
}

async function safeText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}