// ─── Feature 25: Analytics normalization ──────────────────────────────────────
// Each platform adapter returns a different raw shape. These functions turn the
// raw response into the flat PostAnalyticsSnapshot metric set. Best-effort: if
// a value can't be extracted it's left undefined, never fabricated.

import type { PostAnalyticsSnapshot } from "./types";

/**
 * Facebook Graph API insights. Raw shape:
 *   { insights: { data: [{ name: "post_impressions_unique", values: [{value: 120}] }] } }
 * or a flat map: { impressions: 120, ... }. Handles both.
 */
export function normalizeFacebookInsights(raw: unknown): PostAnalyticsSnapshot {
  const value = extractMetricMap(raw);
  return makeSnapshot({
    impressions: pickN(value, "impressions", "impressions_unique"),
    reach: pickN(value, "post_impressions_unique", "reach", "uniqueImpressions"),
    likes: pickN(value, "post_reactions_like_total", "likes", "likeCount"),
    comments: pickN(value, "post_comments_count", "comments", "commentCount"),
    shares: pickN(value, "post_shares_count", "shares", "shareCount"),
    saves: pickN(value, "post_saves_count", "saves"),
    clicks: pickN(value, "post_clicks", "clicks", "linkClicks", "clickCount"),
    profileVisits: pickN(value, "post_profile_visits", "profileVisits", "profile_views"),
    videoViews: pickN(value, "post_video_views", "videoViews", "video_views", "plays"),
    watchTimeSeconds: pickN(value, "post_watch_time", "watchTimeSeconds", "watch_time", "videoViewTime"),
  });
}

/**
 * Instagram Graph API insights. Same nested structure as Facebook.
 */
export function normalizeInstagramInsights(raw: unknown): PostAnalyticsSnapshot {
  const value = extractMetricMap(raw);
  return makeSnapshot({
    impressions: pickN(value, "impressions"),
    reach: pickN(value, "reach"),
    likes: pickN(value, "likes", "likeCount"),
    comments: pickN(value, "comments", "commentCount"),
    saves: pickN(value, "saves"),
    videoViews: pickN(value, "video_views", "videoViews", "plays"),
    clicks: pickN(value, "clicks", "link_clicks", "profile_views"),
    profileVisits: pickN(value, "profile_views", "profileVisits"),
    watchTimeSeconds: pickN(value, "video_watch_time", "watchTimeSeconds", "total_watch_time"),
  });
}

/**
 * LinkedIn Marketing API post analytics. Already flat:
 *   { impressions, clicks, likes, comments, shares, uniqueImpressions, ... }
 */
export function normalizeLinkedInMetrics(raw: unknown): PostAnalyticsSnapshot {
  const value = extractMetricMap(raw);
  return makeSnapshot({
    impressions: pickN(value, "impressions"),
    clicks: pickN(value, "clicks", "clickCount"),
    likes: pickN(value, "likes", "likeCount"),
    comments: pickN(value, "comments", "commentCount"),
    shares: pickN(value, "shares", "shareCount"),
    reach: pickN(value, "uniqueImpressions", "uniqueImpressionsCount", "reach"),
    followerGains: pickN(value, "followerGains", "follower_gains"),
    profileVisits: pickN(value, "profileVisits", "profile_views"),
    watchTimeSeconds: pickN(value, "watchTimeSeconds", "watch_time"),
    videoViews: pickN(value, "videoViews", "video_views", "plays"),
  });
}

/** TikTok (real scopes pending): return empty snapshot — honest, no numbers. */
export function normalizeTikTokInsights(): PostAnalyticsSnapshot {
  return {};
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Recursively flatten a platform response into a metric-name → number map.
 * Handles nested `{ insights: { data: [...] } }` (FB/IG) and flat objects
 * (LinkedIn), plus `{ elements: [...] }` from the LinkedIn projections API.
 */
function extractMetricMap(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== "object") return out;
  walk(raw as Record<string, unknown>, out);
  return out;
}

function walk(node: Record<string, unknown>, out: Record<string, number>): void {
  for (const [key, val] of Object.entries(node)) {
    if (key === "elements" && Array.isArray(val)) {
      for (const el of val) {
        if (el && typeof el === "object") walk(el as Record<string, unknown>, out);
      }
      continue;
    }
    if (key === "insights" && val && typeof val === "object") {
      const rec = val as Record<string, unknown>;
      if (Array.isArray(rec.data)) {
        for (const item of rec.data) {
          if (!item || typeof item !== "object") continue;
          const row = item as Record<string, unknown>;
          if (row.name) {
            const num = extractLastValue(row);
            if (num !== undefined) out[String(row.name)] = num;
          }
        }
      } else {
        walk(rec, out);
      }
      continue;
    }
    // Handle "data" arrays that wrap { value: number } (FB edge cases)
    if (key === "data" && Array.isArray(val) && val.length > 0) {
      const last = val[val.length - 1];
      if (last && typeof last === "object" && "value" in (last as Record<string, unknown>)) {
        const num = toNum((last as Record<string, unknown>).value);
        if (num !== undefined) out[key] = num;
      }
      continue;
    }
    const n = toNum(val);
    if (n !== undefined) out[key] = n;
  }
}

/** Extract numeric value from an FB insight row: row.values[].value (last entry). */
function extractLastValue(row: Record<string, unknown>): number | undefined {
  if (!Array.isArray(row.values)) return undefined;
  const last = row.values[row.values.length - 1] as Record<string, unknown> | undefined;
  if (!last || typeof last !== "object") return undefined;
  return toNum(last.value);
}

function pickN(map: Record<string, number>, ...keys: string[]): number | undefined {
  for (const k of keys) {
    if (k in map && typeof map[k] === "number") return map[k];
  }
  return undefined;
}

/** Build snapshot omitting keys with undefined values (empty → {}). */
function makeSnapshot(input: Record<string, number | undefined>): PostAnalyticsSnapshot {
  const clean: Record<string, number> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) clean[key] = value;
  }
  return clean;
}

function toNum(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const n = Number(value.replace(/,/g, ""));
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}