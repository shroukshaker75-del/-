// ─── Feature 53: AI marketing learning engine ───────────────────────────────
// Derives evidence-backed Learnings from the data the platform already stores:
// ad performance, creatives, and CRM. Pure + deterministic. Confidence is a
// function of sample size (impressions/conversions), and every finding carries
// an evidence record so the MarketingLearning rows are auditable.

import type { SourceSalesRow } from "../crm/sales-insights";

export type LearningConfidence = "HIGH" | "MEDIUM" | "LOW";

export interface LearningDataSource {
  campaigns: number;
  creatives: number;
  impressions: number;
  clicks: number;
  conversions: number;
  spend: number;
  revenue: number;
}

export interface LearningCandidate {
  /** Audience segment name (e.g. "founders"). */
  audience?: string | null;
  /** Platform (META, GOOGLE, TIKTOK …). */
  platform?: string | null;
  /** Content topic/format tag. */
  contentTopic?: string | null;
  ctr: number;
  cpa: number | null;
  roas: number | null;
  data: LearningDataSource;
}

export interface LearningEvidence {
  campaigns: number;
  creatives: number;
  impressions: number;
  conversions: number;
  spend: number;
  revenue: number;
}

export interface LearningFinding {
  audience?: string | null;
  platform?: string | null;
  contentTopic?: string | null;
  finding: string;
  confidence: LearningConfidence;
  evidence: LearningEvidence;
  /** Data family this came from: AD_ANALYTICS | CRM. */
  source: "AD_ANALYTICS" | "CRM";
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Confidence from sample size — small samples must not be trusted. */
export function deriveConfidence(impressions: number, conversions: number): LearningConfidence {
  if (impressions >= 20000 && conversions >= 50) return "HIGH";
  if (impressions >= 5000 && conversions >= 10) return "MEDIUM";
  return "LOW";
}

interface AdGroup {
  key: string;
  label: string;
  field: "audience" | "platform" | "contentTopic";
  cand: LearningCandidate;
}

function distinctGroups(candidates: LearningCandidate[]): AdGroup[] {
  const groups: AdGroup[] = [];
  const seen = new Set<string>();
  for (const cand of candidates) {
    for (const [field, value] of [
      ["audience", cand.audience],
      ["platform", cand.platform],
      ["contentTopic", cand.contentTopic],
    ] as const) {
      if (!value) continue;
      const key = `${field}:${value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      groups.push({ key, label: value, field, cand });
    }
  }
  return groups;
}

const medianOf = (xs: number[]) => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/**
 * Derive learnings from ad-performance groups. Output is capped so repeated
 * scans never spam the learning store with near-duplicates.
 */
export function buildLearningsFromAdData(candidates: LearningCandidate[], max = 5): LearningFinding[] {
  const groups = distinctGroups(candidates);
  if (groups.length === 0) return [];

  const findings: LearningFinding[] = [];
  const ctrs = groups.filter((g) => g.field === "platform").map((g) => g.cand.ctr);
  const medCtr = medianOf(ctrs.length ? ctrs : groups.map((g) => g.cand.ctr));

  const enoughSize = (c: LearningCandidate) =>
    c.data.impressions >= 5000 && c.data.conversions >= 5;

  const sorted = [...groups].filter((g) => enoughSize(g.cand)).sort((a, b) => b.cand.ctr - a.cand.ctr);

  for (const g of sorted) {
    if (findings.length >= max - 1) break;
    const { cand } = g;
    const conf = deriveConfidence(cand.data.impressions, cand.data.conversions);
    const ratio = medCtr > 0 ? cand.ctr / medCtr : 1;
    const winner = ratio >= 1.15 ? "outperforms" : ratio <= 0.85 ? "underperforms" : "matches";
    const quality = winner === "outperforms" ? "a standout" : winner === "underperforms" ? "a laggard" : "average";
    findings.push({
      ...(g.field === "audience" ? { audience: g.label } : g.field === "platform" ? { platform: g.label } : { contentTopic: g.label }),
      finding: `${g.label} ${winner} on CTR at ${cand.ctr.toFixed(2)}% (${ratio >= 1.15 ? Math.round((ratio - 1) * 100) + "% above" : ratio <= 0.85 ? Math.round((1 - ratio) * 100) + "% below" : "on par with"} the account median) — ${quality} segment for ${g.field}.`,
      confidence: conf,
      evidence: evidenceOf(cand),
      source: "AD_ANALYTICS",
    });
  }

  // Platform CPA guidance from ROAS/CPA when present.
  const withPayback = groups
    .filter((g) => g.field === "platform" && g.cand.cpa != null && g.cand.cpa > 0)
    .filter((g) => enoughSize(g.cand))
    .sort((a, b) => (b.cand.roas ?? 0) - (a.cand.roas ?? 0));
  if (withPayback[0] && findings.length < max) {
    const g = withPayback[0];
    findings.push({
      platform: g.label,
      finding: `${g.label} has the best return profile (ROAS ${round2(g.cand.roas ?? 0)}, CPA $${round2(g.cand.cpa ?? 0)}) — bias budget and creative generation toward it.`,
      confidence: deriveConfidence(g.cand.data.impressions, g.cand.data.conversions),
      evidence: evidenceOf(g.cand),
      source: "AD_ANALYTICS",
    });
  }

  return findings;
}

/** CRM-family learnings (revenue efficiency per source). */
export function buildLearningsFromCrmData(rows: SourceSalesRow[], max = 3): LearningFinding[] {
  const active = rows.filter((r) => r.leads > 0 || r.revenue > 0);
  const sorted = active.sort((a, b) => (b.revenue / (b.leads > 0 ? b.leads : 1)) - (a.revenue / (a.leads > 0 ? a.leads : 1)));
  const findings: LearningFinding[] = [];
  for (const r of sorted) {
    if (r.leads <= 0) continue;
    if (findings.length >= max) break;
    const perLead = r.revenue / r.leads;
    findings.push({
      platform: r.source,
      finding: `${r.source} generates $${round2(perLead)} revenue per lead (${r.customers}/${r.leads} converted) — a repeatable, higher-value source for targeting.`,
      confidence: r.leads >= 50 ? "HIGH" : r.leads >= 15 ? "MEDIUM" : "LOW",
      evidence: { campaigns: 0, creatives: 0, impressions: 0, conversions: r.customers, spend: r.spend ?? 0, revenue: r.revenue },
      source: "CRM",
    });
  }
  return findings;
}

function evidenceOf(c: LearningCandidate): LearningEvidence {
  return {
    campaigns: c.data.campaigns,
    creatives: c.data.creatives,
    impressions: c.data.impressions,
    conversions: c.data.conversions,
    spend: c.data.spend,
    revenue: c.data.revenue,
  };
}