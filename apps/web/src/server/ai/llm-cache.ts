// ─── Deterministic-generation cache ───────────────────────────────────────────
// A generation whose prompt is a pure function of persisted workspace data is
// the cheapest token saving available: the second identical request costs zero.
//
// This is not a new idea — /api/personas has shipped this pattern for a while.
// It is factored here because three more routes needed it and each had copied
// the window arithmetic a slightly different way.
//
// What this deliberately does NOT do:
//
//   - It does not cache on a hash of the prompt. The persisted rows are the
//     cache. A prompt hash would need the prompt assembled first, which means
//     paying for every read the hash was supposed to avoid.
//   - It does not serve a stale row past the window. A brain that changed an
//     hour ago should re-derive, not get yesterday's personas back as if they
//     described the current business.
//   - It does not apply to regeneration endpoints. `/api/positioning/[id]/
//     regenerate` exists precisely to force a fresh derivation; adding a cache
//     there would make the button a no-op.
//
// Every response that comes from here carries `cached: true` and `cachedAt` so
// the UI can say so. A user who asked for a fresh answer and silently got a
// stored one has been lied to, and "we saved you tokens" is not an acceptable
// substitute for telling them.

/** Default freshness window for a deterministic generation. */
export const GENERATION_CACHE_MS = 24 * 60 * 60 * 1000; // 24 hours

/** Start of the freshness window — i.e. `now - windowMs`. */
export function cacheWindowStart(
  windowMs: number = GENERATION_CACHE_MS,
  now: number = Date.now(),
): Date {
  return new Date(now - windowMs);
}

/**
 * Loads candidate rows created inside the freshness window and returns them
 * only when there are enough to answer the request.
 *
 * `required` exists so a short cache can never answer a bigger request: a
 * 3-persona set must not be served to someone who asked for 5. The same
 * reasoning applies to a partial name batch — serving 4 of the 12 requested
 * names would look like success and read as a short list.
 *
 * Returns `null` (not an empty array) so callers must handle the miss
 * explicitly rather than accidentally iterating over nothing.
 */
export async function findFreshGeneration<T extends { createdAt: Date }>(
  load: (windowStart: Date) => Promise<T[]>,
  options: { windowMs?: number; required?: number } = {},
): Promise<T[] | null> {
  const { windowMs = GENERATION_CACHE_MS, required = 1 } = options;
  const rows = await load(cacheWindowStart(windowMs));
  return rows.length >= required ? rows : null;
}