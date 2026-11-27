// ─── Feature 41: Creative analytics — per-creative CTR / CPA / ROAS ──────────
// Scores every ad creative from its scoped daily rows, ranks them, and picks
// a winner so the system "learns" which creative wins. Feeding the winner into
// the winning-creative memory (Feature 43) is the caller's job.

import { MIN_CLICKS_TO_ACT, MIN_CONVERSIONS_TO_ACT, round2 } from "./optimizer";
import { summarizePerformance, type AdMetricRow, type PerformanceSummary } from "./analytics";

export interface CreativeEvidence {
  id: string;
  label: string;
  rows: AdMetricRow[];
}

export type CreativeStatus = "EARLY" | "WINNING" | "PROMISING" | "BEHIND";

export interface CreativeScore {
  id: string;
  label: string;
  performance: PerformanceSummary;
  clicks: number;
  conversions: number;
  impressions: number;
  spend: number;
  cpa: number;
  ctr: number;
  roas: number;
  rank: number;
  status: CreativeStatus;
  reason: string;
}

export type CreativeMetric = "cpa" | "ctr" | "roas" | "conversions";

export function scoreCreatives(items: CreativeEvidence[]): CreativeScore[] {
  const scored = items
    .map((item) => {
      const performance = summarizePerformance(item.rows);
      const eligible = performance.clicks >= MIN_CLICKS_TO_ACT && performance.conversions >= MIN_CONVERSIONS_TO_ACT;
      let status: CreativeStatus = "EARLY";
      let reason = `Needs ≥${MIN_CLICKS_TO_ACT} clicks and ≥${MIN_CONVERSIONS_TO_ACT} conversions to rank (${performance.clicks}/${performance.conversions} now).`;
      if (eligible) {
        status = performance.roas > 0 && performance.roas < 1 ? "BEHIND" : "PROMISING";
        reason = performance.roas > 0 && performance.roas < 1
          ? `ROAS ${performance.roas} is under break-even — refresh or retarget.`
          : `Eligible: ${performance.clicks} clicks, ${performance.conversions} conversions.`;
      }
      return {
        id: item.id,
        label: item.label,
        performance,
        clicks: performance.clicks,
        conversions: performance.conversions,
        impressions: performance.impressions,
        spend: performance.spend,
        cpa: performance.cpa,
        ctr: performance.ctr,
        roas: performance.roas,
        rank: 0,
        status,
        reason,
      };
    })
    .filter((s) => s.clicks > 0 || s.impressions > 0);

  // Sort: eligible first (CPA ascending), then by CTR as a tiebreak, EARLY last.
  scored.sort((a, b) => {
    const aEligible = a.status !== "EARLY" ? 0 : 1;
    const bEligible = b.status !== "EARLY" ? 0 : 1;
    if (aEligible !== bEligible) return aEligible - bEligible;
    const aKey = a.cpa > 0 ? a.cpa : Number.POSITIVE_INFINITY;
    const bKey = b.cpa > 0 ? b.cpa : Number.POSITIVE_INFINITY;
    if (aKey !== bKey) return aKey - bKey;
    return b.ctr - a.ctr;
  });

  const winnerId = scored.length > 0 && scored[0].status !== "EARLY" ? scored[0].id : null;
  return scored.map((s, i) => ({
    ...s,
    rank: i + 1,
    status: s.id === winnerId ? "WINNING" : s.status,
    reason: s.id === winnerId && s.status !== "EARLY" ? "Best CPA among eligible creatives." : s.reason,
  }));
}

/** The creative to learn from — the #1 eligible score, else null. */
export function pickWinningCreative(scores: CreativeScore[]): CreativeScore | null {
  return scores.find((s) => s.status === "WINNING") ?? null;
}