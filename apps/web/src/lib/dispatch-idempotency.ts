// ─── Phase 4.1: dispatch idempotency replay cache ─────────────────────────────
// Same Idempotency-Key + org → byte-identical replay without re-executing.
// Per-process memory (24h TTL): the DB upserts stay the source of truth, so a
// restart only costs a re-computation that converges to the same "already"
// answer. A Redis-backed store can replace this map without touching callers.

interface CacheEntry {
  status: number;
  body: unknown;
  headers: Record<string, string>;
  expiresAt: number;
}

const replayCache = new Map<string, CacheEntry>();
const TTL_MS = 24 * 3_600_000;
const MAX_ENTRIES = 2000;

function prune(): void {
  const now = Date.now();
  for (const [k, v] of replayCache) {
    if (v.expiresAt <= now) replayCache.delete(k);
  }
  if (replayCache.size > MAX_ENTRIES) {
    const keys = [...replayCache.keys()].slice(0, replayCache.size - MAX_ENTRIES);
    for (const k of keys) replayCache.delete(k);
  }
}

export function getReplay(key: string): CacheEntry | null {
  const hit = replayCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    replayCache.delete(key);
    return null;
  }
  return hit;
}

export function setReplay(
  key: string,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  prune();
  replayCache.set(key, { status, body, headers, expiresAt: Date.now() + TTL_MS });
}
