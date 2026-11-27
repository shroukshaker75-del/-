// ─── Feature 42: Hook intelligence — classification + pattern discovery ─────
// Deterministic keyword classifier plus aggregate pattern analysis over the
// recorded hook metrics (CTR / watch time / conversions / CPA / revenue) so
// the AI can learn which hook types win for this business. The LLM narrative
// extension lives in the caller (route/worker) — the math is pure here.

import { round2 } from "./optimizer";

export type HookType =
  | "CURIOSITY"
  | "DISCOUNT"
  | "EDUCATION"
  | "SOCIAL_PROOF"
  | "URGENCY"
  | "PAIN_POINT"
  | "RESULT"
  | "QUESTION"
  | "OTHER";

export const HOOK_TYPES: HookType[] = [
  "CURIOSITY",
  "DISCOUNT",
  "EDUCATION",
  "SOCIAL_PROOF",
  "URGENCY",
  "PAIN_POINT",
  "RESULT",
  "QUESTION",
  "OTHER",
];

const RULES: Array<[RegExp, HookType]> = [
  // Strongest offers first: an explicit discount/price marker beats a curiosity phrase.
  [/\d+\s*%\s*off|save\s+\$?(\d+|\d+%)|discount|promo\s*code|free\s+(shipping|trial|consult)|sale\s+now|today's\s+sale|deal\s+of|bogo|buy\s+one\s+get|limited\s+time\s+offer/i, "DISCOUNT"],
  [/\bbefore\s+it'?s\s+gone\b|hurry|only\s+\d+\s+(spots|seats|left|days)|today\s+only|last\s+chance|while\s+supplies\s+last|don'?t\s+miss|closes?\s+soon|countdown|ends?\s+(tonight|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)$|expires/i, "URGENCY"],
  [/did\s+you\s+know|ever\s+wonder|why\s+do|how\s+does|the\s+unknown|surprising|never\s+knew|behind\s+the\s+scenes|revealed|sneak\s+peek|untold|secret|truth\s+about|inside\s+look|here'?s\s+what\s+no\s+one|curious/i, "CURIOSITY"],
  [/\?\s*$|is\s+your|is\s+it\s+worth|has\s+anyone|have\s+you\s+ever|are\s+you\s+(really\s+)?(ready|paying|doing)|should\s+you|would\s+you/i, "QUESTION"],
  [/step-by-step|how\s+to|proven|results|learn\s+how|guide|masterclass|course|strategy|tutorial|roadmap|framework|system\s+that|blueprint/i, "EDUCATION"],
  [/struggl|frustrat|avoid|wasting|pain|overwhelm|not\s+worth|fail|missed\s+out|keeping\s+you\s+up|fed\s+up|stuck|inefficient|outdated|mistake|waste\s+your\s+time|broken|slow\s+down/i, "PAIN_POINT"],
  [/join\s+\d|people\s+love|thousands?\s+of|customers|review|trusted|award|bestseller|members|communities|named\s+best/i, "SOCIAL_PROOF"],
  [/achiev|grow|double|triple|maximize|boost|increase|win|score|crush|skyrocket|unlock|transform|\b10x\b|2x\b/i, "RESULT"],
];

/** Classify a hook line into a HookType using ordered keyword rules. */
export function classifyHook(text: string): HookType {
  const t = String(text ?? "").trim();
  if (!t) return "OTHER";
  for (const [re, type] of RULES) {
    if (re.test(t)) return type;
  }
  return "OTHER";
}

export interface HookRecord {
  text: string;
  hookType: HookType | null;
  platform?: string;
  impressions: number;
  clicks: number;
  conversions: number;
  watchTimeSeconds: number;
  cpa: number | null;
  revenue: number | null;
  ctr: number | null;
}

export interface HookPattern {
  hookType: HookType;
  count: number;
  impressions: number;
  conversions: number;
  avgCtr: number;
  avgCpa: number | null;
  avgRevenue: number | null;
  avgWatchTimeSeconds: number;
}

export interface HookPatternAnalysis {
  patterns: HookPattern[];
  best: HookType | null;
  worst: HookType | null;
  method: "deterministic";
}

/** Group hook records by type and average their metrics (sorted best CTR first). */
export function analyzeHookPatterns(hooks: HookRecord[]): HookPatternAnalysis {
  const byType = new Map<HookType, Array<{ sumCtr: number; sumCpa: number; sumRevenue: number; sumWatch: number }>>();
  for (const h of hooks) {
    const type = h.hookType ?? classifyHook(h.text);
    const bucket = byType.get(type) ?? [];
    bucket.push({
      sumCtr: h.impressions > 0 && h.clicks > 0 ? (h.clicks / h.impressions) * 100 : 0,
      sumCpa: h.cpa ?? 0,
      sumRevenue: h.revenue ?? 0,
      sumWatch: h.watchTimeSeconds,
    });
    byType.set(type, bucket);
  }

  const patterns: HookPattern[] = [...byType.entries()]
    .map(([hookType, buckets]) => {
      const count = buckets.length;
      const impressions = hooks.filter((h) => (h.hookType ?? classifyHook(h.text)) === hookType).reduce((a, h) => a + h.impressions, 0);
      const conversions = hooks.filter((h) => (h.hookType ?? classifyHook(h.text)) === hookType).reduce((a, h) => a + h.conversions, 0);
      const sumCtr = buckets.reduce((a, b) => a + b.sumCtr, 0);
      const withCpa = buckets.filter((b) => b.sumCpa > 0).length;
      const sumCpa = buckets.reduce((a, b) => a + b.sumCpa, 0);
      const withRev = buckets.filter((b) => b.sumRevenue > 0).length;
      const sumRev = buckets.reduce((a, b) => a + b.sumRevenue, 0);
      const sumWatch = buckets.reduce((a, b) => a + b.sumWatch, 0);
      return {
        hookType,
        count,
        impressions,
        conversions,
        avgCtr: round2(sumCtr / Math.max(count, 1)),
        avgCpa: withCpa > 0 ? round2(sumCpa / withCpa) : null,
        avgRevenue: withRev > 0 ? round2(sumRev / withRev) : null,
        avgWatchTimeSeconds: count > 0 ? Math.round(sumWatch / count) : 0,
      };
    })
    .sort((a, b) => b.avgCtr - a.avgCtr);

  const meaningful = patterns.filter((p) => p.count >= 2 && p.impressions >= 1000);
  const best = meaningful[0]?.hookType ?? null;
  const worst = meaningful.length > 1 ? meaningful[meaningful.length - 1].hookType : null;

  return { patterns, best, worst, method: "deterministic" };
}