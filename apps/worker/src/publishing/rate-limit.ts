import type IORedis from "ioredis";
import {
  getPostLimit,
  isWithinLimit,
  msUntilWindowFrees,
} from "@ai-marketing-os/domain";

// ─── Phase 4.1: per-platform, per-account publish rate limiting ───────────────
// Sliding window over successful provider calls. Redis-backed when available
// (shared across worker replicas); in-memory fallback otherwise (documented
// degraded mode — a single replica stays correct, multi-replica may over-send).

const WINDOW_MS = 3_600_000;
const KEY_PREFIX = "ratelimit:publish:";

export type SlotResult = { ok: true } | { ok: false; retryAfterMs: number };

const memoryBuckets = new Map<string, number[]>();

function memoryAcquire(key: string, now: number, limit: number): SlotResult {
  const list = (memoryBuckets.get(key) ?? []).filter((t) => t > now - WINDOW_MS && t <= now);
  if (!isWithinLimit(list, now, limit, WINDOW_MS)) {
    return { ok: false, retryAfterMs: Math.max(1000, msUntilWindowFrees(list, now, WINDOW_MS)) };
  }
  list.push(now);
  memoryBuckets.set(key, list);
  return { ok: true };
}

export async function acquirePublishSlot(
  redis: IORedis | null,
  platform: string,
  accountId: string,
  nowMs: number = Date.now(),
): Promise<SlotResult> {
  const limit = getPostLimit(platform);
  const key = `${KEY_PREFIX}${platform}:${accountId}`;
  if (!redis) return memoryAcquire(key, nowMs, limit);
  try {
    const member = `${nowMs}:${Math.floor(Math.random() * 1e9)}`;
    const cutoff = nowMs - WINDOW_MS;
    const multi = redis.multi();
    multi.zremrangebyscore(key, 0, cutoff);
    multi.zcard(key);
    const results = (await multi.exec()) as Array<[Error | null, unknown]> | null;
    const count = typeof results?.[1]?.[1] === "number" ? (results[1][1] as number) : 0;
    if (count >= limit) {
      const oldest = await redis.zrange(key, 0, 0, "WITHSCORES");
      const oldestScore = oldest.length >= 2 ? Number(oldest[1]) : NaN;
      const retryAfterMs = Number.isFinite(oldestScore)
        ? Math.max(1000, oldestScore + WINDOW_MS - nowMs)
        : 60_000;
      return { ok: false, retryAfterMs };
    }
    const pipe = redis.multi();
    pipe.zadd(key, nowMs, member);
    pipe.pexpire(key, WINDOW_MS + 60_000);
    await pipe.exec();
    return { ok: true };
  } catch {
    // Redis blip → degraded memory mode rather than blocking publishes.
    return memoryAcquire(key, nowMs, limit);
  }
}

/** Test hook: clear the in-memory fallback buckets. */
export function clearMemoryBuckets(): void {
  memoryBuckets.clear();
}
