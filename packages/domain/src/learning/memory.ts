// ─── Feature 54: Marketing memory — permanent winning-facts store ───────────
// Pure helpers that turn proven outcomes into MarketingMemory rows. Winning
// creatives (Feature 43) and high-confidence learnings (Feature 53) are both
// promoted here so the platform can recall "what wins" without re-analysis.

import type { WinningElement, WinningElementType } from "../ads/memory";
import type { LearningFinding } from "./learning";

export type MemoryElementType =
  | "AUDIENCE"
  | "PLATFORM"
  | "FORMAT"
  | "HOOK"
  | "OFFER"
  | "CTA"
  | "CREATIVE"
  | "TIME"
  | "PRICE_POINT"
  | "CAMPAIGN";

export type MemorySource = "WINNING_CREATIVE" | "LEARNING";

export interface MemoryPromotion {
  elementType: MemoryElementType;
  value: string;
  /** Free-form evidence string/JSON for the MarketingMemory.evidence column. */
  evidence: string;
  source: MemorySource;
}

/** Winning-creative element types map onto memory categories. */
export function mapElementType(t: WinningElementType): MemoryElementType {
  switch (t) {
    case "HOOK":
      return "HOOK";
    case "CTA":
      return "CTA";
    case "AUDIENCE":
      return "AUDIENCE";
    case "OFFER":
      return "OFFER";
    case "PLATFORM":
      return "PLATFORM";
    case "TIME":
      return "TIME";
    case "HEADLINE":
    case "IMAGE":
    case "VIDEO":
    default:
      return "CREATIVE";
  }
}

/** Promote fresh winning-creative elements into memory rows. */
export function promoteWinningElementsToMemory(elements: WinningElement[]): MemoryPromotion[] {
  return elements.map((e) => ({
    elementType: mapElementType(e.elementType),
    value: e.value,
    evidence: JSON.stringify({
      sourceCreativeId: e.evidence.sourceCreativeId,
      sourceLabel: e.evidence.sourceLabel,
      platform: e.evidence.platform ?? null,
      ctr: e.metrics.ctr,
      cpa: e.metrics.cpa,
      clicks: e.metrics.clicks,
      conversions: e.metrics.conversions,
    }),
    source: "WINNING_CREATIVE",
  }));
}

/**
 * Promote high-confidence learnings into permanent memory. A HIGH/plausible
 * MEDIUM confidence finding becomes a durable fact (winning platform/audience/
 * format). Content topics map onto FORMAT so the memory covers creative format.
 */
export function promoteLearningsToMemory(
  learnings: LearningFinding[],
  minConfidence: "HIGH" | "MEDIUM" | "LOW" = "MEDIUM"
): MemoryPromotion[] {
  const out: MemoryPromotion[] = [];
  const confRank = { HIGH: 3, MEDIUM: 2, LOW: 1 };
  const candidates: Array<{ type: MemoryElementType; value: string; l: LearningFinding }> = [];

  for (const l of learnings) {
    if (confRank[l.confidence] < confRank[minConfidence]) continue;
    if (l.platform) candidates.push({ type: "PLATFORM", value: l.platform, l });
    if (l.audience) candidates.push({ type: "AUDIENCE", value: l.audience, l });
    if (l.contentTopic) candidates.push({ type: "FORMAT", value: l.contentTopic, l });
  }

  const seen = new Set<string>();
  for (const c of candidates.sort((a, b) => confRank[b.l.confidence] - confRank[a.l.confidence])) {
    const key = `${c.type}:${c.value.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      elementType: c.type,
      value: c.value,
      evidence: JSON.stringify({
        finding: c.l.finding,
        confidence: c.l.confidence,
        from: "LEARNING",
      }),
      source: "LEARNING",
    });
  }
  return out;
}