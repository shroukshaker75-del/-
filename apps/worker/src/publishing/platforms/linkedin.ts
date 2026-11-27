import { readFile } from "node:fs/promises";
import type { SocialPlatform } from "@ai-marketing-os/domain";
import type {
  AnalyticsQuery,
  PlatformAdapter,
  PublishError,
  PublishInput,
  PublishResult,
} from "./types";

// ─── Feature 24: LinkedIn Marketing API provider ──────────────────────────────
// Company page posts: text, images, videos, article shares.
//
// Upload flow:
//   1. POST /rest/uploads?initializeUpload=true   → upload URLs + media ID
//   2. PUT  returned binary upload URL              → raw media bytes
//   3. POST /rest/posts                             → published post
//
// Before real tokens are present the adapter returns CREDENTIALS_MISSING —
// honest, no fake completions.

const LINKEDIN_API_BASE = "https://api.linkedin.com";
const LINKEDIN_UPLOAD_BASE = "https://api.linkedin.com";
/**
 * The Marketing API requires a versioned header (YYYYMM). LinkedIn rejects
 * versions older than roughly a year, so this is overridable without a deploy:
 * LINKEDIN_API_VERSION=202602.
 */
const LINKEDIN_API_VERSION =
  process.env.LINKEDIN_API_VERSION?.trim() || "202601";
const RESTLI_PROTOCOL_VERSION = "2.0.0";

function linkedInHeaders(
  token: string,
  extra?: Record<string, string>,
): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "LinkedIn-Version": LINKEDIN_API_VERSION,
    "X-Restli-Protocol-Version": RESTLI_PROTOCOL_VERSION,
    ...(extra ?? {}),
  };
}

interface LinkedInProviderOptions {
  apiBase?: string;
  uploadBase?: string;
}

// ─── Shared LinkedIn API client ───────────────────────────────────────────────

class LinkedInApiClient {
  readonly apiBase: string;
  readonly uploadBase: string;

  constructor(apiBase: string, uploadBase: string) {
    this.apiBase = apiBase;
    this.uploadBase = uploadBase;
  }

  async postJson<T>(
    path: string,
    token: string,
    body: Record<string, unknown>,
    base?: string,
  ): Promise<T> {
    const response = await fetch(`${base ?? this.apiBase}${path}`, {
      method: "POST",
      headers: linkedInHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new LinkedInUpstreamError(text || `HTTP ${response.status}`, response.status);
    }
    return parseResponse<T>(response, text);
  }

  async putBinary(url: string, token: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const response = await fetch(url, {
      method: "PUT",
      headers: linkedInHeaders(token, { "Content-Type": contentType }),
      body: bytes,
    });
    const text = await response.text();
    if (!response.ok) {
      throw new LinkedInUpstreamError(text || `HTTP ${response.status}`, response.status);
    }
  }

  async get<T>(path: string, token: string): Promise<T> {
    const response = await fetch(`${this.apiBase}${path}`, {
      method: "GET",
      headers: linkedInHeaders(token, { Accept: "application/json" }),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new LinkedInUpstreamError(text || `HTTP ${response.status}`, response.status);
    }
    return parseResponse<T>(response, text);
  }
}

/**
 * Rest.li responses are frequently 201 with an EMPTY body plus the created
 * id in `x-restli-id`. Treating that as "invalid JSON" turned successful posts
 * into failures (and a retry then double-posts).
 */
function parseResponse<T>(response: Response, text: string): T {
  const restliId = response.headers.get("x-restli-id") ?? undefined;
  if (!text.trim()) {
    return (restliId ? { id: restliId } : {}) as T;
  }
  try {
    const parsed = JSON.parse(text) as T & { id?: string };
    if (!parsed.id && restliId) return { ...parsed, id: restliId };
    return parsed;
  } catch {
    throw new LinkedInUpstreamError(text || "invalid JSON", response.status);
  }
}

// ─── Author resolution (member vs organization) ──────────────────────────────
// The stored accountId may be a full URN (preferred), a raw organization id,
// or a member's opaque sub. Guessing wrong publishes under the wrong person or
// fails with an opaque 403. URNs are trusted; raw numeric ids are organizations;
// otherwise the account flavor / LINKEDIN_AUTHOR_TYPE decides.

export type LinkedInAuthor =
  | { ok: true; urn: string; kind: "organization" | "person" }
  | { ok: false; message: string };

export function resolveLinkedInAuthor(
  accountId: string | null | undefined,
  accountType?: string | null,
  env: NodeJS.ProcessEnv = process.env,
): LinkedInAuthor {
  const raw = accountId?.trim() ?? "";
  if (!raw) {
    return {
      ok: false,
      message:
        "No LinkedIn author id stored on this account — reconnect it so the profile/company URN is saved.",
    };
  }

  const urn = /^urn:li:(organization|person):([^\s:]+)$/i.exec(raw);
  if (urn) {
    const kind = urn[1].toLowerCase() === "person" ? "person" : "organization";
    return { ok: true, urn: `urn:li:${kind}:${urn[2]}`, kind };
  }
  if (/^urn:li:/i.test(raw)) {
    return {
      ok: false,
      message: `LinkedIn author "${raw}" is not a supported organization/person URN — reconnect the account.`,
    };
  }

  const prefixed = /^(organization|person):([^\s:]+)$/i.exec(raw);
  if (prefixed) {
    const kind = prefixed[1].toLowerCase() === "person" ? "person" : "organization";
    return { ok: true, urn: `urn:li:${kind}:${prefixed[2]}`, kind };
  }

  // Numeric ids are company page ids (legacy rows stored them bare).
  if (/^\d+$/.test(raw)) {
    return { ok: true, urn: `urn:li:organization:${raw}`, kind: "organization" };
  }

  const flavor = `${accountType ?? ""} ${env.LINKEDIN_AUTHOR_TYPE ?? ""}`;
  const kind = /person|member|profile|individual/i.test(flavor)
    ? "person"
    : "organization";
  return { ok: true, urn: `urn:li:${kind}:${raw}`, kind };
}

async function readLinkedInMedia(
  localPath: string | undefined,
  remoteUrl: string | undefined,
  isVideo: boolean,
): Promise<
  | { ok: true; bytes: Uint8Array; contentType: string }
  | { ok: false; message: string }
> {
  if (localPath) {
    try {
      const bytes = await readFile(localPath);
      if (bytes.byteLength === 0) {
        return { ok: false, message: `Media file ${localPath} is empty.` };
      }
      return {
        ok: true,
        bytes,
        contentType: isVideo ? "video/mp4" : "image/jpeg",
      };
    } catch {
      return {
        ok: false,
        message: `Media file ${localPath} could not be read from disk — re-attach it, then retry.`,
      };
    }
  }
  if (!remoteUrl) {
    return { ok: false, message: "No local file or media URL was supplied." };
  }
  try {
    const response = await fetch(remoteUrl, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) {
      return {
        ok: false,
        message: `Media URL ${remoteUrl} responded ${response.status}.`,
      };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength === 0) {
      return { ok: false, message: `Media URL ${remoteUrl} returned an empty file.` };
    }
    const headerType = response.headers.get("content-type")?.split(";")[0]?.trim();
    return {
      ok: true,
      bytes,
      contentType:
        headerType || (isVideo ? "video/mp4" : "image/jpeg"),
    };
  } catch {
    return {
      ok: false,
      message: `Media URL ${remoteUrl} could not be downloaded.`,
    };
  }
}

function mediaIsVideo(input: PublishInput): boolean {
  const mime = input.media.mimeType?.toLowerCase() ?? "";
  const path = input.media.filePath ?? input.media.url ?? "";
  return mime.startsWith("video/") || /\.(mp4|mov|m4v|webm|avi)$/i.test(path);
}

// ─── LinkedIn adapter ─────────────────────────────────────────────────────────

export function createLinkedInProvider(
  options: LinkedInProviderOptions = {},
): PlatformAdapter {
  const client = new LinkedInApiClient(
    options.apiBase ?? LINKEDIN_API_BASE,
    options.uploadBase ?? LINKEDIN_UPLOAD_BASE,
  );

  return {
    platform: "LINKEDIN" as SocialPlatform,

    async publish(input: PublishInput): Promise<PublishResult> {
      const token = input.accessToken?.trim();
      if (!token) {
        return fail({
          code: "CREDENTIALS_MISSING",
          message: "No LinkedIn access token on this account — connect it before publishing.",
          retryable: false,
        });
      }

      const author = resolveLinkedInAuthor(input.accountId, input.accountType);
      if (!author.ok) {
        return fail({
          code: "VALIDATION_ERROR",
          message: author.message,
          retryable: false,
        });
      }

      const commentary = buildCopyBlock(input);
      const localPath = input.media.filePath?.trim();
      const remoteUrl = input.media.url?.trim();
      const hasMedia = Boolean(localPath || remoteUrl);

      try {
        let content: Record<string, unknown> | undefined;

        // If media is present, register upload → upload binary → attach.
        // Local files are read from disk; they used to be silently ignored.
        if (hasMedia) {
          const isVideo = mediaIsVideo(input);
          const mediaType = isVideo ? "VIDEO" : "IMAGE";

          const mediaBytes = await readLinkedInMedia(
            localPath,
            remoteUrl,
            isVideo,
          );
          if (!mediaBytes.ok) {
            return fail({
              code: "MEDIA_UNAVAILABLE",
              message: mediaBytes.message,
              retryable: false,
            });
          }

          // 1. Register upload (owner MUST match the post author).
          const registerResp = await client.postJson<{
            value?: {
              uploadUrl?: string;
              uploadInstructions?: Array<{ uploadUrl?: string }>;
              asset?: string;
              mediaId?: string;
            };
          }>("/rest/uploads?initializeUpload=true", token, {
            initializeUploadRequest: {
              owner: author.urn,
              registrations: [{ mediaType, uploadMechanism: "LinkedInUploadMedia" }],
            },
          });

          const regValue = registerResp.value;
          const uploadUrl =
            regValue?.uploadInstructions?.[0]?.uploadUrl ?? regValue?.uploadUrl;
          const assetId = regValue?.asset ?? regValue?.mediaId ?? "";
          if (!uploadUrl || !assetId) {
            return fail({
              code: "MEDIA_UNAVAILABLE",
              message:
                `LinkedIn did not return an upload URL/asset for ${localPath ?? remoteUrl} — ` +
                `nothing was posted. Check that the connected account can upload media for ${author.urn}.`,
              retryable: false,
            });
          }

          // 2. Upload binary
          await client.putBinary(
            uploadUrl,
            token,
            mediaBytes.bytes,
            mediaBytes.contentType,
          );

          // 3. Attach to content
          content = {
            media: {
              id: assetId,
              ...(isVideo
                ? { title: "Video", description: commentary.slice(0, 200) }
                : {}),
            },
          };
        } else if (input.media.mimeType) {
          // A media MIME was supplied but there is nothing to upload. Fail
          // instead of silently publishing a text-only post.
          return fail({
            code: "MEDIA_UNAVAILABLE",
            message:
              "Media was requested but no local file or URL was supplied — re-attach the creative, then retry.",
            retryable: false,
          });
        }

        // 4. Create post
        const postBody: Record<string, unknown> = {
          author: author.urn,
          commentary,
          visibility: "PUBLIC",
          distribution: {
            feedDistribution: "MAIN_FEED",
            targetEntities: [],
            thirdPartyDistributionChannels: [],
          },
          ...(content ? { content } : {}),
        };

        const postResp = await client.postJson<{ id?: string }>(
          "/rest/posts",
          token,
          postBody,
        );

        // Rest.li returns the created URN in x-restli-id (often with no body).
        const resourceId = postResp.id ?? "";
        if (!resourceId) {
          return fail({
            code: "PROVIDER_REJECTED",
            message:
              "LinkedIn accepted the post but returned no post URN — check the profile before retrying.",
            retryable: false,
          });
        }

        return {
          ok: true,
          externalPostId: resourceId,
          note: `Post published to LinkedIn ${author.kind === "person" ? "member profile" : "organization page"}.`,
        };
      } catch (error) {
        return mapError(error, author);
      }
    },

    async getAnalytics(query: AnalyticsQuery): Promise<Record<string, unknown> | null> {
      const token = query.accessToken?.trim();
      if (!token) return null;
      const author = resolveLinkedInAuthor(query.accountId);
      if (!author.ok) return null;
      try {
        const stats = await client.get<{ elements?: Array<{ impressions?: number; clickCount?: number; likeCount?: number; commentCount?: number; shareCount?: number }> }>(
          `/rest/postAnalytics?author=${encodeURIComponent(author.urn)}&q=posts&posts=List(${query.externalPostId})&projection=(elements(*(impressions,clickCount,likeCount,commentCount,shareCount)))`,
          token,
        );
        const element = stats.elements?.[0];
        if (!element) return null;
        return {
          impressions: element.impressions,
          clicks: element.clickCount,
          likes: element.likeCount,
          comments: element.commentCount,
          shares: element.shareCount,
          fetchedAt: new Date().toISOString(),
        };
      } catch {
        return null;
      }
    },
  };
}

// ─── Error taxonomy ───────────────────────────────────────────────────────────

class LinkedInUpstreamError extends Error {
  readonly status: number;
  readonly payload: string;
  constructor(payload: string, status: number) {
    super(`LinkedIn upstream ${status}: ${payload.slice(0, 200)}`);
    this.name = "LinkedInUpstreamError";
    this.payload = payload;
    this.status = status;
  }
}

function isUpstream(error: unknown): error is LinkedInUpstreamError {
  return error instanceof LinkedInUpstreamError;
}

function mapError(
  error: unknown,
  author?: { urn: string; kind: "organization" | "person" },
): PublishResult {
  const payload = isUpstream(error) ? error.payload : String(error);
  const status = isUpstream(error) ? error.status : 0;
  const who = author?.urn ?? "the connected account";

  if (status === 401) {
    return fail({
      code: "CREDENTIALS_MISSING",
      message: `LinkedIn rejected the access token (401) for ${who} — it expired or was revoked. Reconnect the account, then retry.`,
      retryable: false,
    });
  }
  if (status === 403) {
    return fail({
      code: "CREDENTIALS_MISSING",
      message:
        `LinkedIn refused permission (403) to post as ${who}. Reconnect the ${author?.kind === "person" ? "member" : "company page"} and grant ` +
        `${author?.kind === "person" ? "w_member_social" : "w_organization_social (and admin access to the page)"}, then retry.`,
      retryable: false,
    });
  }
  if (/EXPIRED_ACCESS_TOKEN|invalid.*token|token.*expired|unauthorized|UNAUTHORIZED/i.test(payload)) {
    return fail({
      code: "CREDENTIALS_MISSING",
      message: `LinkedIn rejected credentials for ${who}: ${payload.slice(0, 300)} — reconnect the account.`,
      retryable: false,
    });
  }
  if (/429|rate limit/i.test(payload)) {
    return fail({
      code: "RATE_LIMITED",
      message: `LinkedIn rate-limited the request: ${payload.slice(0, 300)}`,
      retryable: true,
    });
  }
  if (status === 0 || /timeout|network|econn/i.test(payload)) {
    return fail({
      code: "TRANSIENT",
      message: `LinkedIn network/timeout error: ${payload.slice(0, 300)}`,
      retryable: true,
    });
  }
  return fail({
    code: "PROVIDER_REJECTED",
    message: `LinkedIn publish failed for ${who}: ${payload.slice(0, 300)}`,
    retryable: /5\d\d/.test(payload) || (status >= 500 && status < 600),
  });
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fail(error: PublishError): PublishResult {
  return { ok: false, error };
}

function buildCopyBlock(input: PublishInput): string {
  const parts: string[] = [input.caption];
  if (input.hashtags?.length) {
    parts.push(
      input.hashtags.map((tag) => (tag.startsWith("#") ? tag : `#${tag}`)).join(" "),
    );
  }
  if (input.cta) parts.push(input.cta);
  return parts.filter((part) => part.trim().length > 0).join("\n\n").slice(0, 3000);
}