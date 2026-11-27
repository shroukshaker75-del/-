// ─── Feature 46: Creative fatigue detector ─────────────────────────────────────
// Compares a creative's recent CTR against its earlier baseline. When the
// recent CTR slides ≥25% below baseline (with enough impressions to trust the
// numbers), the creative is flagged as fatigued so it can be refreshed or
// rotated. Fully deterministic — no LLM required to make the call.

import { round2 } from "./optimizer";

export interface FatigueDayMetric {
  date: Date | string;
  ctr: number;
  impressions: number;
}

export interface FatigueVerdict {
  fatigued: boolean;
  baselineCtr: number;
  recentCtr: number;
  declinePct: number;
  reason: "NEED_MORE_DATA" | "TRENDING_DOWN" | "HEALTHY";
  days: number;
  minImpressions: number;
}

export const FATIGUE_DECLINE_THRESHOLD = 0.25;
export const FATIGUE_MIN_IMPRESSIONS = 500;

function avg(list: number[]): number {
  if (list.length === 0) return 0;
  return list.reduce((a, b) => a + b, 0) / list.length;
}

export function detectFatigue(
  series: FatigueDayMetric[],
  opts: { minImpressions?: number; declineThreshold?: number } = {}
): FatigueVerdict {
  const minImpressions = opts.minImpressions ?? FATIGUE_MIN_IMPRESSIONS;
  const declineThreshold = opts.declineThreshold ?? FATIGUE_DECLINE_THRESHOLD;

  const days = series
    .filter((d) => d.impressions > 0 && Number.isFinite(d.ctr))
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  const minute = {
    fatigued: false,
    baselineCtr: 0,
    recentCtr: 0,
    declinePct: 0,
    reason: "HEALTHY" as const,
    days: days.length,
    minImpressions,
  };
  if (days.length < 4) {
    return { ...minute, reason: "NEED_MORE_DATA" };
  }

  const mid = Math.floor(days.length / 2);
  const baseline = avg(days.slice(0, mid).map((d) => d.ctr));
  const recentWindow = Math.max(2, Math.floor(days.length / 3));
  const recent = avg(days.slice(-recentWindow).map((d) => d.ctr));

  const recentImpressions = days.slice(-recentWindow).reduce((a, d) => a + d.impressions, 0);
  if (recentImpressions < minImpressions || baseline < 0.01) {
    return { ...minute, baselineCtr: round2(baseline), recentCtr: round2(recent), declinePct: 0, reason: "NEED_MORE_DATA" };
  }

  const declinePct = ((baseline - recent) / baseline) * 100;
  const fatigued = declinePct >= (declineThreshold * 100) && recent < baseline;
  return {
    fatigued,
    baselineCtr: round2(baseline),
    recentCtr: round2(recent),
    declinePct: round2(declinePct),
    reason: fatigued ? "TRENDING_DOWN" : "HEALTHY",
    days: days.length,
    minImpressions,
  };
}