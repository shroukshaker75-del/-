// ─── Feature 39: Ad Budget Optimizer — pure decision logic ────────────────────
// Cross-platform CPA/ROAS comparison using only the evidence actually present.
// Deterministic and conservative: never recommends a spend change unless the
// evidence meets a minimum threshold. Human review is the gate — these rows
// are advisory only.

export type OptRecAction = "scale_up" | "scale_down" | "hold" | "investigate" | "stop";

export interface OptSubject {
  key: string;
  label: string;
  platform?: string;
  clicks: number;
  leads: number;
  conversions: number;
  impressions: number;
  spendEstimate: number;
  roas?: number;
  cpa?: number;
}

export interface OptRecommendation {
  subject: string;
  cpa?: number;
  roas?: number;
  spend?: number;
  recommendation: OptRecAction;
  reasoning: string;
  confidence: "LOW" | "MEDIUM" | "HIGH";
  estimatedImpact?: number;
}

export const MIN_CLICKS_TO_ACT = 30;
export const MIN_CONVERSIONS_TO_ACT = 3;

export function optimize(evidence: OptSubject[]): OptRecommendation[] {
  const out: OptRecommendation[] = [];
  for (const s of evidence) {
    if (s.clicks === 0) {
      out.push({
        subject: s.key,
        recommendation: "hold",
        reasoning: `No click data for ${s.label} yet — hold spend until reporting accumulates.`,
        confidence: "LOW",
      });
      continue;
    }

    const enough = s.clicks >= MIN_CLICKS_TO_ACT && s.conversions >= MIN_CONVERSIONS_TO_ACT;
    if (!enough) {
      const need = Math.max(0, MIN_CLICKS_TO_ACT - s.clicks);
      out.push({
        subject: s.key,
        recommendation: "hold",
        reasoning: `Only ${s.clicks} clicks / ${s.conversions} conversions for ${s.label} — needs ~${need} more clicks before a scale call is safe.`,
        confidence: "LOW",
      });
      continue;
    }

    const conversionRate = (s.conversions / s.clicks) * 100;
    const ctr = s.impressions > 0 ? (s.clicks / s.impressions) * 100 : 0;

    let rec: OptRecAction = "hold";
    let reasoning = "";
    let confidence: OptRecommendation["confidence"] = "MEDIUM";

    if (conversionRate >= 4 && ctr >= 1.5) {
      rec = "scale_up";
      reasoning = `${s.label} converts at ${round2(conversionRate)}% (CTR ${round2(ctr)}%) — well above average, worth trialing a higher daily budget.`;
      confidence = "HIGH";
    } else if (conversionRate >= 2 && ctr >= 0.8) {
      rec = "scale_up";
      reasoning = `${s.label} is healthy (${round2(conversionRate)}% conv, ${round2(ctr)}% CTR); a modest budget bump is reasonable.`;
      confidence = "MEDIUM";
    } else if (conversionRate >= 1) {
      rec = "hold";
      reasoning = `${s.label} performs in line with typical ranges (${round2(conversionRate)}% conv). Hold budget and re-check after more spend.`;
      confidence = "MEDIUM";
    } else if (ctr < 0.5) {
      rec = "investigate";
      reasoning = `${s.label} has a low CTR (${round2(ctr)}%) — likely a creative/targeting mismatch. Investigate before scaling.`;
      confidence = "MEDIUM";
    } else {
      rec = "scale_down";
      reasoning = `${s.label} converts weakly (${round2(conversionRate)}%). Trim budget or refresh the creative before scaling again.`;
      confidence = "HIGH";
    }

    const impact = rec === "scale_up" ? s.clicks * 0.2 : rec === "scale_down" ? -(s.clicks * 0.15) : 0;
    out.push({
      subject: s.key,
      cpa: s.cpa,
      roas: s.roas,
      spend: s.spendEstimate,
      recommendation: rec,
      reasoning,
      confidence,
      estimatedImpact: Math.round(impact),
    });
  }
  return out;
}

export function round2(v: number): number {
  return Math.round(v * 100) / 100;
}