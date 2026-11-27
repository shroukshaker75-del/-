import type { TrendCategory, TrendDataPoint, TrendItem } from "./types";

/**
 * Maximum age (ms) for a trend before it's considered expired.
 * Default: 7 days.
 */
export const TREND_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Minimum lift (%) required to register a content-type trend. */
export const MIN_CONTENT_TYPE_LIFT_PCT = 25;

/** Minimum number of data points per window to trigger detection. */
export const MIN_DATA_POINTS = 5;

/**
 * Pure function: detects engagement spikes in a sorted time-series.
 * A spike is a snapshot with engagementRate > 2× the window mean.
 * Returns one trend item per spike (deduplicated by publishTargetId).
 */
export function detectEngagementSpikes(
  points: TrendDataPoint[],
): TrendItem[] {
  if (points.length < MIN_DATA_POINTS) return [];

  const mean =
    points.reduce((s, p) => s + (p.engagementRate ?? p.impressions > 0
      ? ((p.likes + p.comments + p.shares) / p.impressions) * 100
      : 0), 0) / points.length;

  if (mean === 0) return [];

  const spikes: TrendItem[] = [];
  const seen = new Set<string>();

  for (const p of points) {
    if (seen.has(p.publishTargetId)) continue;
    const rate = p.engagementRate ?? (p.impressions > 0
      ? ((p.likes + p.comments + p.shares) / p.impressions) * 100
      : 0);
    if (rate > mean * 2) {
      seen.add(p.publishTargetId);
      spikes.push({
        organizationId: "",
        businessBrainId: "",
        platform: p.platform,
        category: "ENGAGEMENT_SPIKE",
        signal: rate.toFixed(1) + "% engagement",
        momentumScore: Math.min(100, (rate / mean) * 20),
        volumeDelta: ((rate - mean) / mean) * 100,
        samplePostIds: [p.publishTargetId],
        sourcePostCount: 1,
        expiresAt: new Date(Date.now() + TREND_TTL_MS),
        status: "ACTIVE",
      });
    }
  }
  return spikes;
}

/**
 * Pure function: compares two 7-day windows of analytics data to detect
 * content type or platform-level rises. Groups by `groupFn` (defaults
 * to content type from ContentAsset).
 *
 * Returns one TrendItem per group where (currentMean - priorMean) / priorMean ≥ liftPct.
 */
export function detectRisingSegments(
  currentWindow: TrendDataPoint[],
  priorWindow: TrendDataPoint[],
  opts?: {
    liftPct?: number;
    groupFn?: (p: TrendDataPoint) => string;
    orgId?: string;
    brainId?: string;
  },
): TrendItem[] {
  const liftPct = opts?.liftPct ?? MIN_CONTENT_TYPE_LIFT_PCT;
  const groupFn = opts?.groupFn ?? ((p: TrendDataPoint) => p.contentAssetType ?? "UNKNOWN");
  const now = Date.now();

  const groupCurrent = groupByKey(currentWindow, groupFn);
  const groupPrior = groupByKey(priorWindow, groupFn);

  const results: TrendItem[] = [];

  for (const [key, currentPts] of Object.entries(groupCurrent)) {
    const priorPts = groupPrior[key] ?? [];
    if (currentPts.length < MIN_DATA_POINTS || priorPts.length < MIN_DATA_POINTS) continue;

    const currentMean = avgEngagement(currentPts);
    const priorMean = avgEngagement(priorPts);
    if (priorMean === 0) continue;

    const delta = ((currentMean - priorMean) / priorMean) * 100;
    if (delta < liftPct) continue;

    const momentum = Math.min(100, (delta / liftPct) * 50);

    results.push({
      organizationId: opts?.orgId ?? "",
      businessBrainId: opts?.brainId ?? "",
      platform: deducePlatform(currentPts),
      category: "CONTENT_TYPE_RISE",
      signal: key,
      momentumScore: momentum,
      volumeDelta: delta,
      samplePostIds: currentPts.slice(0, 5).map((p) => p.publishTargetId),
      sourcePostCount: currentPts.length,
      expiresAt: new Date(now + TREND_TTL_MS),
      status: "ACTIVE",
    });
  }

  return results;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function groupByKey(
  points: TrendDataPoint[],
  fn: (p: TrendDataPoint) => string,
): Record<string, TrendDataPoint[]> {
  const groups: Record<string, TrendDataPoint[]> = {};
  for (const p of points) {
    const key = fn(p);
    (groups[key] ??= []).push(p);
  }
  return groups;
}

function avgEngagement(pts: TrendDataPoint[]): number {
  if (pts.length === 0) return 0;
  const totalImpressions = pts.reduce((s, p) => s + p.impressions, 0);
  if (totalImpressions === 0) return 0;
  const totalEngagement = pts.reduce((s, p) => s + p.likes + p.comments + p.shares, 0);
  return (totalEngagement / totalImpressions) * 100;
}

function deducePlatform(pts: TrendDataPoint[]): string {
  for (const p of pts) {
    if (p.platform) return p.platform;
  }
  return "UNKNOWN";
}
