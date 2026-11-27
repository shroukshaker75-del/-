// ─── Feature 43: Winning creative memory — extract + reuse institutional skills ─
// Pure extraction of "what keeps winning" from scored creatives so the platform
// remembers proven hooks/headlines/CTAs and can suggest fatigue fixes and
// variations later (Features 46/47). Pairs with the WinningCreative model.

import { round2, MIN_CLICKS_TO_ACT, MIN_CONVERSIONS_TO_ACT } from "./optimizer";
import type { CreativeScore, CreativeMetric } from "./creative-analytics";

export type WinningElementType =
  | "HOOK"
  | "HEADLINE"
  | "IMAGE"
  | "VIDEO"
  | "CTA"
  | "AUDIENCE"
  | "OFFER"
  | "PLATFORM"
  | "TIME";

export interface WinningElement {
  elementType: WinningElementType;
  value: string;
  metrics: {
    ctr: number | null;
    cpa: number | null;
    roas: number | null;
    clicks: number;
    conversions: number;
  };
  evidence: {
    sourceCreativeId: string;
    sourceLabel: string;
    platform?: string | null;
  };
}

export interface CreativeSampleInput {
  id: string;
  label: string;
  variant?: string | null;
  headline: string | null;
  primaryText: string | null;
  cta: string | null;
  platform?: string | null;
  mediaPrompt?: string | null;
}

export interface ExtractionInput {
  samples: CreativeSampleInput[];
  scores: CreativeScore[];
}

/** First sentence of a hook, or first 60 chars as a fallback. */
export function extractHookFromPrimaryText(text: string): string {
  const t = String(text ?? "").trim();
  if (!t) return "";
  const m = t.match(/^.*?[.!?](?=\s|$)/);
  const firstSentence = m?.[0]?.trim() ?? "";
  return firstSentence.length >= 6 ? firstSentence : t.slice(0, 60).trim();
}

const METRIC_FOR: Record<CreativeMetric, keyof CreativeScore> = {
  cpa: "cpa",
  ctr: "ctr",
  roas: "roas",
  conversions: "conversions",
};

export function extractWinningElements(input: ExtractionInput): WinningElement[] {
  const { samples, scores } = input;
  const eligible = scores
    .filter(
      (s) => s.clicks >= MIN_CLICKS_TO_ACT && s.conversions >= MIN_CONVERSIONS_TO_ACT && s.cpa > 0
    )
    .sort((a, b) => a.rank - b.rank);
  if (eligible.length === 0) return [];

  const winners = eligible.slice(0, 5); // top 5 by rank (best CPA first)
  const elements: WinningElement[] = [];
  const seen = new Set<string>();

  const push = (elementType: WinningElementType, value: string, sample: CreativeSampleInput, score: CreativeScore) => {
    if (!value || value.length < 3) return;
    const key = `${elementType}:${value.toLowerCase().trim()}`;
    if (seen.has(key)) return;
    seen.add(key);
    elements.push({
      elementType,
      value: value.trim(),
      metrics: {
        ctr: score.ctr > 0 ? score.ctr : null,
        cpa: score.cpa > 0 ? score.cpa : null,
        roas: score.roas > 0 ? score.roas : null,
        clicks: score.clicks,
        conversions: score.conversions,
      },
      evidence: {
        sourceCreativeId: sample.id,
        sourceLabel: sample.label,
        platform: sample.platform ?? null,
      },
    });
  };

  for (const score of winners) {
    const sample = samples.find((s) => s.id === score.id);
    if (!sample) continue;
    if (sample.primaryText) push("HOOK", extractHookFromPrimaryText(sample.primaryText), sample, score);
    if (sample.headline) push("HEADLINE", sample.headline, sample, score);
    if (sample.cta) push("CTA", sample.cta, sample, score);
    if (sample.mediaPrompt) push("VIDEO", sample.mediaPrompt, sample, score);
  }

  return elements;
}

const FALLBACK_TEMPLATES = [
  "Flip the winning hook into a question your audience asks every week.",
  "Reuse the winning CTA with a first-person benefit opener.",
  "Pair the winning hook with a concrete number the customer recognizes.",
  "Frame the winning headline through the competitor's biggest weakness.",
  "Recombine two winning elements into one 'before / after' hook.",
];

/** Deterministic variation suggestions for a fatigued creative (Feature 46 reuse). */
export function suggestVariations(winningElements: WinningElement[], count = 5): string[] {
  const hook = winningElements.find((e) => e.elementType === "HOOK")?.value ?? null;
  const headline = winningElements.find((e) => e.elementType === "HEADLINE")?.value ?? null;
  const cta = winningElements.find((e) => e.elementType === "CTA")?.value ?? null;

  const suggestions: string[] = [];
  if (hook) suggestions.push(`New angle that starts with what worked: “${hook}” — then answers the #1 objection.`);
  if (hook) suggestions.push(`Turn the winning hook (“${hook}”) into a scarcity variant: add “today only”.`);
  if (headline) suggestions.push(`Keep the proven angle but swap the headline: “${headline}” reworded for a new platform.`);
  if (cta) suggestions.push(`Keep the creative but swap the CTA to a tested one: “${cta}”.`);
  if (hook && headline) suggestions.push(`Combine the winning hook with the winning headline framing in a question format.`);
  for (const t of FALLBACK_TEMPLATES) {
    if (suggestions.length >= count) break;
    suggestions.push(t);
  }
  return suggestions.slice(0, count);
}