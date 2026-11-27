import type { JobsOptions } from "bullmq";

// ─── Shared Redis queue connection (producer side) ────────────────────────────
// Every web-side queue (onboarding, ads, publishing, media, research, scanner,
// …) connects through here. Centralised because the previous per-queue setup
// had two defects that made HTTP requests hang forever:
//
//   1. `connection: { url: REDIS_URL }` — `url` is not an ioredis option, so the
//      value was silently ignored and ioredis fell back to localhost:6379.
//   2. `maxRetriesPerRequest: null` — BullMQ's recommendation for *workers*,
//      but wrong for a producer: it means retry forever. Combined with an
//      awaited `queue.add()` inside a request handler, a Redis that accepts the
//      TCP connection but never answers left the request pending indefinitely
//      (observed: POST /api/onboarding hung >60s, POST /api/ads/google/recommend
//      likewise, even though both had already committed their DB work).
//
// The rules now enforced for every producer:
//   - Parse REDIS_URL properly into host/port/db.
//   - Bound retries and the connect attempt.
//   - Fail fast when disconnected instead of queueing commands offline, so
//     `add()` rejects quickly and each route's existing catch/503 path runs.
//   - `addJob` additionally caps the whole enqueue with a deadline, so even a
//     silently-wedged Redis cannot hold a request open.

/** How long an enqueue may take before we give up and report failure. */
const ENQUEUE_DEADLINE_MS = 3_000;

export interface RedisConnectionOptions {
  host: string;
  port: number;
  username?: string;
  password?: string;
  db?: number;
  /** Bounded: a producer must fail fast rather than retry forever. */
  maxRetriesPerRequest: number;
  /** Fail commands issued while disconnected instead of buffering them. */
  enableOfflineQueue: boolean;
  connectTimeout: number;
  /** Give up reconnecting after a few attempts. */
  retryStrategy: (times: number) => number | null;
}

/** True when a Redis URL is configured at all. */
export function redisConfigured(): boolean {
  const url = process.env.REDIS_URL;
  return typeof url === "string" && url.trim().length > 0;
}

/**
 * Build connection options from REDIS_URL. Callers must check
 * {@link redisConfigured} first (they all already branch on REDIS_URL being
 * present, to keep skipping queues in local dev).
 */
export function redisConnectionOptions(): RedisConnectionOptions {
  let host = "127.0.0.1";
  let port = 6379;
  let username: string | undefined;
  let password: string | undefined;
  let db: number | undefined;

  try {
    const parsed = new URL(process.env.REDIS_URL as string);
    host = parsed.hostname || host;
    port = parsed.port ? Number(parsed.port) : port;
    if (parsed.username) username = decodeURIComponent(parsed.username);
    if (parsed.password) password = decodeURIComponent(parsed.password);
    if (parsed.pathname && parsed.pathname.length > 1) {
      const pathDb = Number(parsed.pathname.slice(1));
      if (Number.isInteger(pathDb) && pathDb >= 0) db = pathDb;
    }
  } catch {
    // Malformed REDIS_URL — fall back to localhost rather than throwing inside
    // a request handler.
  }

  return {
    host,
    port,
    username,
    password,
    db,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 2_000,
    retryStrategy: (times) => (times > 3 ? null : Math.min(times * 200, 1_000)),
  };
}

/**
 * Add a job with a hard deadline. Resolves true when the job was accepted,
 * false when Redis was unavailable, misconfigured, or too slow.
 *
 * Never rejects: queueing is a best-effort side effect and must not turn a
 * successful database write into a failed request.
 */
export async function addJob<T>(
  queue: {
    add: (name: string, data: T, opts?: JobsOptions) => Promise<unknown>;
  } | null,
  name: string,
  data: T,
  opts?: JobsOptions,
): Promise<boolean> {
  if (!queue) return false;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<false>((resolve) => {
    timer = setTimeout(() => {
      console.warn(
        `[queue] enqueue "${name}" exceeded ${ENQUEUE_DEADLINE_MS}ms — continuing without it`,
      );
      resolve(false);
    }, ENQUEUE_DEADLINE_MS);
  });

  try {
    const accepted = await Promise.race([
      queue.add(name, data, opts).then(() => true as const),
      deadline,
    ]);
    return accepted;
  } catch (error) {
    console.warn(
      `[queue] failed to enqueue "${name}":`,
      error instanceof Error ? error.message : error,
    );
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
