import type { SocialPlatform } from "@ai-marketing-os/domain";

// ─── Feature 21: Platform publishing contract (generic, zero provider names) ──
// The one vocabulary the publishing worker speaks: turn a media asset + copy
// into a post on some platform. Concrete providers (TikTok today, Instagram
// tomorrow) implement this behind the registry — nothing else ever hears a
// provider name.

/** Media to publish: a local file on disk (preferred) or a remote URL. */
export interface PublishMedia {
  filePath?: string;
  url?: string;
  /** MIME/probe metadata if known (used for provider format decisions). */
  mimeType?: string;
  durationSeconds?: number;
}

export interface PublishInput {
  platform: SocialPlatform;
  /** Adapter-persistent account id at the provider, e.g. TikTok open_id. */
  accountId: string;
  /** Display/handle for error messages only. */
  username?: string;
  /**
   * Free-form account flavor from SocialAccount.type (e.g. "Company Page",
   * "Personal Profile"). Adapters use it only to disambiguate an author when
   * the stored accountId is not already a provider URN.
   */
  accountType?: string | null;
  /** Provider access token (may be absent → typed credentials error). */
  accessToken?: string | null;
  media: PublishMedia;
  /** Compose everything pasted together at publish time (slots → copy). */
  caption: string;
  hashtags?: string[];
  cta?: string;
  /** When the post should go live (null/undefined = publish now). */
  scheduledFor?: Date | null;
}

export type PublishErrorCode =
  | "CREDENTIALS_MISSING"
  | "MEDIA_UNAVAILABLE"
  | "MEDIA_INVALID"
  | "PROVIDER_REJECTED"
  | "RATE_LIMITED"
  | "TRANSIENT"
  | "UNSUPPORTED"
  /** The stored account data cannot be used (e.g. bad author URN). */
  | "VALIDATION_ERROR"
  /** Provider accepted the upload but it is a draft/private — NOT a public post. */
  | "NOT_PUBLIC";

export interface PublishError {
  code: PublishErrorCode;
  message: string;
  /** True when re-queuing the job has a chance of helping. */
  retryable: boolean;
}

export type PublishDelivery = "PUBLIC" | "DRAFT" | "PRIVATE";

export type PublishResult =
  | {
      ok: true;
      /** Provider post id (present when the platform returns one). */
      externalPostId?: string;
      /** Best-effort initial analytics snapshotted at publish. */
      analytics?: Record<string, unknown>;
      /**
       * Where the content actually landed. Optional for backwards
       * compatibility — adapters that cannot tell leave it undefined.
       */
      delivery?: PublishDelivery;
      /**
       * True ONLY when the provider confirmed the post is publicly visible.
       * `false` means the upload succeeded but the content is a draft or
       * private and MUST NOT be reported to the user as a published post.
       * `undefined` = adapter made no claim (legacy behavior).
       */
      publiclyVisible?: boolean;
      /** Provider-specific note (e.g. draft-mode placement). */
      note?: string;
    }
  | {
      ok: false;
      error: PublishError;
    };

export interface AnalyticsQuery {
  platform: SocialPlatform;
  accountId: string;
  accessToken?: string | null;
  externalPostId: string;
}

/**
 * A native trending-topic item reported by a platform adapter (optional).
 * Signals are best-effort — the TikTok/Instagram/Facebook adapters currently
 * return null (no native trending API with current scopes), LinkedIn is the
 * nominal first adopter.
 */
export interface TrendingTopic {
  signal: string;
  /** Optional content type / form factor qualifier, e.g. "REEL". */
  contentType?: string;
  /** Raw volume or rank as reported by the platform, if any. */
  volume?: number;
}

/**
 * What the app can ask a platform to do. Implementing this is the whole job
 * of a provider — scheduling, retries, and the DB live in the worker, not here.
 */
export interface PlatformAdapter {
  platform: SocialPlatform;
  publish(input: PublishInput): Promise<PublishResult>;
  getAnalytics?(query: AnalyticsQuery): Promise<Record<string, unknown> | null>;
  /** Feature 29: native trend discovery. Optional — absent = no native trends. */
  getTrendingTopics?(query: {
    platform: SocialPlatform;
    accountId: string;
    accessToken?: string | null;
  }): Promise<TrendingTopic[] | null>;
}