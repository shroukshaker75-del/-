// ─── Feature 45: Anomaly detection — campaign-level rule engine ──────────────
// Turns scoped AdCampaignDaily series into discrete, dedupe-able anomaly flags
// (CPA spikes, CTR collapse, spend spikes, conversion/delivery stops, frequency
// saturation) that surface as alerts on the ads dashboard. Deterministic rules,
// no LLM; each flag carries an href + key matching the app's Alert convention.

import { round2 } from "./optimizer";
import type { AdMetricRowWithDate } from "./analytics";

export interface AnomalyOpts {
  /** Minimum number of data points before a campaign is analyzed. */
  minDays?: number;
  cpaSpikeFactor?: number;
  ctrCollapseFactor?: number;
  spendSpikeFactor?: number;
  conversionStopDays?: number;
  deliveryStopDays?: number;
  maxFrequency?: number;
}

export type AnomalySeverity = "critical" | "warning" | "info";

export interface AnomalyFlag {
  type:
    | "CPA_SPIKE"
    | "CTR_COLLAPSE"
    | "SPEND_SPIKE"
    | "CONVERSION_STOP"
    | "DELIVERY_STOP"
    | "FREQUENCY_HIGH"
    | "AUDIENCE_SATURATION";
  severity: AnomalySeverity;
  title: string;
  detail: string;
  href: string;
  key: string;
}

export interface CampaignEvidence {
  id: string;
  name: string;
  platform: string;
  status: string;
  dailies: AdMetricRowWithDate[];
}

const DEFAULTS: Required<AnomalyOpts> = {
  minDays: 3,
  cpaSpikeFactor: 2,
  ctrCollapseFactor: 0.5,
  spendSpikeFactor: 3,
  conversionStopDays: 2,
  deliveryStopDays: 2,
  maxFrequency: 2.5,
};

function avgNonZero(list: number[]): number {
  const vals = list.filter((n) => Number.isFinite(n) && n > 0);
  return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
}

export function detectCampaignAnomalies(campaigns: CampaignEvidence[], opts: AnomalyOpts = {}): AnomalyFlag[] {
  const c = { ...DEFAULTS, ...opts };
  const flags: AnomalyFlag[] = [];

  for (const campaign of campaigns) {
    const byDay = new Map<string, AdMetricRowWithDate>();
    for (const d of campaign.dailies) byDay.set(new Date(d.date).toISOString().slice(0, 10), d);
    const days = [...byDay.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, d]) => d);
    if (days.length < c.minDays) continue;

    const today = days[days.length - 1];
    const prior = days.slice(0, -1);
    const window = prior.slice(-Math.max(c.minDays * 2, 6));
    const yielded = prior.reduce((a, d) => a + (d.conversions > 0 ? 1 : 0), 0);
    const hadDelivery = prior.some((d) => d.impressions > 0);

    const avgCpa = avgNonZero(window.map((d) => (d.conversions > 0 ? d.spend / d.conversions : 0)));
    const avgCtr = avgNonZero(window.map((d) => (d.impressions > 0 ? (d.clicks / d.impressions) * 100 : 0)));
    const avgSpend = avgNonZero(window.map((d) => d.spend));

    // 1. CPA spike: today's CPA jumps above the 2x rolling average.
    if (avgCpa > 0 && today.conversions > 0) {
      const todayCpa = today.spend / today.conversions;
      if (todayCpa > avgCpa * c.cpaSpikeFactor) {
        flags.push({
          type: "CPA_SPIKE",
          severity: "critical",
          title: `CPA spike on ${campaign.name}`,
          detail: `CPA today is ${round2(todayCpa)} vs a ${round2(avgCpa)} rolling average — check landing page and targeting.`,
          href: "/ads",
          key: `CPA_SPIKE:${campaign.id}`,
        });
      }
    }

    // 2. CTR collapse: spend is normal but engagement halves.
    if (avgCtr >= 0.01 && today.impressions >= 500) {
      const todayCtr = (today.clicks / today.impressions) * 100;
      if (todayCtr < avgCtr * c.ctrCollapseFactor) {
        flags.push({
          type: "CTR_COLLAPSE",
          severity: "warning",
          title: `CTR collapse on ${campaign.name}`,
          detail: `CTR dropped to ${round2(todayCtr)}% vs a ${round2(avgCtr)}% rolling average — creative may be fatigued.`,
          href: "/ads",
          key: `CTR_COLLAPSE:${campaign.id}`,
        });
      }
    }

    // 3. Spend spike: spend balloons without a matching CPA change.
    if (avgSpend > 0 && today.spend >= 10 && today.spend > avgSpend * c.spendSpikeFactor) {
      flags.push({
        type: "SPEND_SPIKE",
        severity: today.spend > avgSpend * (c.spendSpikeFactor * 2) ? "critical" : "warning",
        title: `Spend spike on ${campaign.name}`,
        detail: `Spend today is ${round2(today.spend)} vs a ${round2(avgSpend)} rolling average. Confirm budget pacing on ${campaign.platform}.`,
        href: "/ads",
        key: `SPEND_SPIKE:${campaign.id}`,
      });
    }

    // 4. Conversion stop: had conversions recently, then went dark.
    const recentWindowMax = Math.max(7, c.conversionStopDays * 3);
    const recentSlice = days.slice(-recentWindowMax);
    if (yielded > 0 && recentSlice.some((d) => d.conversions > 0)) {
      const lastConvIndex = recentSlice.map((d, i) => (d.conversions > 0 ? i : -1)).filter((i) => i >= 0).pop() ?? -1;
      const silentDays = recentSlice.length - 1 - lastConvIndex;
      if (silentDays >= c.conversionStopDays) {
        flags.push({
          type: "CONVERSION_STOP",
          severity: "critical",
          title: `Conversions stopped on ${campaign.name}`,
          detail: `No conversions for ${silentDays} day${silentDays > 1 ? "s" : ""} after ${yielded} prior conversion${yielded > 1 ? "s" : ""}.`,
          href: "/ads",
          key: `CONVERSION_STOP:${campaign.id}`,
        });
      }
    }

    // 5. Delivery stop: active campaign quietly stopped serving ads.
    if (campaign.status === "ACTIVE" && hadDelivery) {
      const lastImprIndex = days.map((d, i) => (d.impressions > 0 ? i : -1)).filter((i) => i >= 0).pop() ?? -1;
      const quietDays = days.length - 1 - lastImprIndex;
      if (quietDays >= c.deliveryStopDays) {
        flags.push({
          type: "DELIVERY_STOP",
          severity: "critical",
          title: `${campaign.name} stopped delivering`,
          detail: `No impressions for ${quietDays} day${quietDays > 1 ? "s" : ""} while the campaign is still active. Check the ${campaign.platform} ad account.`,
          href: "/ads",
          key: `DELIVERY_STOP:${campaign.id}`,
        });
      }
    }

    // 6. Frequency high: audience seeing the ad too many times (reach data).
    const freq = today.frequency ?? (today.impressions > 0 && today.reach > 0 ? today.impressions / today.reach : 0);
    if (freq > c.maxFrequency) {
      flags.push({
        type: "FREQUENCY_HIGH",
        severity: "warning",
        title: `High frequency on ${campaign.name}`,
        detail: `Audience now sees this ad ~${round2(freq)} times — refresh creative or widen the audience.`,
        href: "/ads",
        key: `FREQUENCY_HIGH:${campaign.id}`,
      });
    }

    // 7. Audience saturation: impressions eroded while spend stayed flat.
    const spendTrend = window.slice(-3).map((d) => d.spend);
    if (spendTrend.length === 3) {
      const spendFlat = spendTrend.every((s) => s >= 1) && spendTrend[2] >= spendTrend[0] * 0.8;
      const avgImp = window.slice(-3).map((d) => d.impressions);
      if (spendFlat && avgImp[0] >= 1000 && avgImp[2] < avgImp[0] * 0.5) {
        flags.push({
          type: "AUDIENCE_SATURATION",
          severity: "info",
          title: `Audience saturation on ${campaign.name}`,
          detail: "Spend is flat but impressions fell >50% — the audience is saturated; widen targeting.",
          href: "/ads",
          key: `AUDIENCE_SATURATION:${campaign.id}`,
        });
      }
    }
  }

  // Severity ordering: criticals first.
  return flags.sort((a, b) => {
    const order: Record<AnomalySeverity, number> = { critical: 0, warning: 1, info: 2 };
    return order[a.severity] - order[b.severity];
  });
}