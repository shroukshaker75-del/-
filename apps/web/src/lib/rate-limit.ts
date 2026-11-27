import { NextRequest, NextResponse } from "next/server";
import IORedis from "ioredis";

// ─── Shared Redis rate limiter (Phase 2 hardening) ──────────────────────────
// Fixed-window counters per client IP. Same philosophy as `redis-queue.ts`:
// bounded, fail-fast, and fail-OPEN when Redis is unreachable (a down Redis
// must degrade abuse protection, never take the app offline — the outage is
// logged loudly so it cannot hide).
//
// Coverage grows per module in Phase 3. Phase 2 wires the three cost-bearing
// POSTs touched by the role-guard retrofit (offers, pricing, approvals file).
// Auth and AI-generation endpoints follow the same one-line pattern.

interface Preset {
  limit: number;
  windowMs: number;
}

export const RATE_PRESETS = {
  /** Cost-bearing generation/file actions: 30/min per IP. */
  GENERATE: { limit: 30, windowMs: 60_000 },
  /** Expensive AI endpoints (ask, agents, synthesis): 20/min per IP. */
  AI: { limit: 20, windowMs: 60_000 },
  /** Auth-adjacent endpoints: 10/min per IP. */
  AUTH: { limit: 10, windowMs: 60_000 },
  /** Publishing / scheduling actions: 20/min per IP. */
  PUBLISH: { limit: 20, windowMs: 60_000 },
  /** Ordinary config mutations (automations, workflows, schedules): 60/min per IP. */
  MUTATE: { limit: 60, windowMs: 60_000 },
} satisfies Record<string, Preset>;

export type RatePresetName = keyof typeof RATE_PRESETS;

export function bucketKey(preset: RatePresetName, req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  const ip = (forwarded?.split(",")[0]?.trim() || "unknown").slice(0, 80);
  const window = Math.floor(Date.now() / RATE_PRESETS[preset].windowMs);
  return `rl:${preset}:${window}:${ip}`;
}

type RedisLike = {
  incr(key: string): Promise<number>;
  pttl(key: string): Promise<number>;
  pexpire(key: string, ms: number): Promise<unknown>;
};

let client: RedisLike | null = null;
let warned = false;

async function getClient(): Promise<RedisLike | null> {
  if (client) return client;
  if (!process.env.REDIS_URL?.trim()) {
    if (!warned) {
      warned = true;
      console.error("[ratelimit] REDIS_URL is not set — rate limiting is OFF (fail-open).");
    }
    return null;
  }
  try {
    const url = new URL(process.env.REDIS_URL);
    const redis = new IORedis({
      host: url.hostname || "127.0.0.1",
      port: url.port ? Number(url.port) : 6379,
      password: url.password ? decodeURIComponent(url.password) : undefined,
      maxRetriesPerRequest: 1,
      connectTimeout: 1_500,
      retryStrategy: (times: number) => (times > 2 ? null : 200),
    });
    // Bound the whole handshake: a wedged Redis must not hold the request.
    await Promise.race([
      redis.ping(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("redis connect timeout")), 2_000),
      ),
    ]);
    client = redis as unknown as RedisLike;
    return client;
  } catch (error) {
    if (!warned) {
      warned = true;
      console.error(
        "[ratelimit] Redis unavailable — rate limiting is OFF (fail-open).",
        error instanceof Error ? error.message : String(error),
      );
    }
    return null;
  }
}

export interface RateCheck {
  allowed: boolean;
  remaining: number;
  resetMs: number;
}

/** Returns allowed=false (fail-open) when Redis is unreachable. */
export async function checkRateLimit(
  preset: RatePresetName,
  req: NextRequest,
): Promise<RateCheck> {
  const { limit, windowMs } = RATE_PRESETS[preset];
  const redis = await getClient();
  if (!redis) return { allowed: true, remaining: limit, resetMs: windowMs };
  const key = bucketKey(preset, req);
  try {
    const count = await redis.incr(key);
    if (count === 1) await redis.pexpire(key, windowMs);
    const ttl = await redis.pttl(key);
    return {
      allowed: count <= limit,
      remaining: Math.max(0, limit - count),
      resetMs: ttl > 0 ? ttl : windowMs,
    };
  } catch {
    return { allowed: true, remaining: limit, resetMs: windowMs };
  }
}

/** 429 response with a machine code the UI guidance registry understands. */
export function rateLimitResponse(resetMs: number): NextResponse {
  return NextResponse.json(
    { error: "RATE_LIMITED", message: "Too many requests — slow down and retry shortly." },
    {
      status: 429,
      headers: { "Retry-After": String(Math.max(1, Math.ceil(resetMs / 1000))) },
    },
  );
}
