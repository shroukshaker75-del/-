// ─── Feature 40: Ad performance dashboard math — pure derivation ─────────────
// Turns raw AdCampaignDaily rows into the headline dashboard: spend,
// impressions, reach, clicks, CTR, CPC, CPM, leads, conversions, CPA, revenue,
// ROAS. Deterministic — no platform data is invented here, only derived rates
// from the metrics a reporting row actually carries.

import { round2 } from "./optimizer";

export interface AdMetricRow {
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  leads: number;
  conversions: number;
  revenue: number;
  frequency?: number | null;
}

export interface AdMetricRowWithDate extends AdMetricRow {
  date: Date | string;
}

export interface PerformanceSummary extends AdMetricRow {
  /** clicks ÷ impressions × 100 */
  ctr: number;
  /** spend ÷ clicks */
  cpc: number;
  /** spend per 1,000 impressions */
  cpm: number;
  /** spend ÷ conversions */
  cpa: number;
  /** revenue ÷ spend */
  roas: number;
}

export function summarizePerformance(rows: AdMetricRow[]): PerformanceSummary {
  let spend = 0;
  let impressions = 0;
  let reach = 0;
  let clicks = 0;
  let leads = 0;
  let conversions = 0;
  let revenue = 0;
  for (const r of rows) {
    spend += r.spend;
    impressions += r.impressions;
    reach += r.reach;
    clicks += r.clicks;
    leads += r.leads;
    conversions += r.conversions;
    revenue += r.revenue;
  }
  return {
    spend: round2(spend),
    impressions: round2(impressions),
    reach: round2(reach),
    clicks: round2(clicks),
    leads: round2(leads),
    conversions: round2(conversions),
    revenue: round2(revenue),
    frequency: null,
    ctr: impressions > 0 ? round2((clicks / impressions) * 100) : 0,
    cpc: clicks > 0 ? round2(spend / clicks) : 0,
    cpm: impressions > 0 ? round2(spend / (impressions / 1000)) : 0,
    cpa: conversions > 0 ? round2(spend / conversions) : 0,
    roas: spend > 0 ? round2(revenue / spend) : 0,
  };
}

export interface DailyTrendPoint {
  date: string;
  summary: PerformanceSummary;
}

/** Roll rows up into one summary per calendar day, oldest first. */
export function dailyTrendSeries(rows: AdMetricRowWithDate[]): DailyTrendPoint[] {
  const byDay = new Map<string, AdMetricRow[]>();
  for (const r of rows) {
    const iso = new Date(r.date).toISOString().slice(0, 10);
    const bucket = byDay.get(iso) ?? [];
    bucket.push(r);
    byDay.set(iso, bucket);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, rows]) => ({ date, summary: summarizePerformance(rows) }));
}

/** Signed % change from `previous` to `current` (null when either is 0/undefined). */
export function percentChange(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) return null;
  return round2(((current - previous) / Math.abs(previous)) * 100);
}