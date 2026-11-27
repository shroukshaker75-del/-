import { z } from "zod";

// ─── AI credits: internal cost table + wallet rules ─────────────────────────
// The pricing page sells business value (campaigns, calendars, analytics) and
// a credit balance. It never exposes per-model infra costs. This table is the
// only place that maps a product action to a credit price, so provider costs
// can change without touching the UI or the plan catalog.
//
// Costs are deliberately coarse: text is cheap, strategy is mid, media is
// expensive. That is what protects margins when one customer writes 500
// captions and another renders 20 videos.

/** Stable action ids. Feature routes map to these, never to raw numbers. */
export const CREDIT_ACTIONS = [
  "idea",
  "caption",
  "adCopy",
  "strategy",
  "image",
  "imageVariations",
  "shortVideo",
  "premiumVideo",
  "defaultText",
] as const;
export type CreditAction = (typeof CREDIT_ACTIONS)[number];

/**
 * Internal credit price per action. Tune freely when provider costs change —
 * call sites reference the action name, not the number.
 */
export const CREDIT_COSTS: Record<CreditAction, number> = {
  idea: 5,
  caption: 5,
  adCopy: 10,
  strategy: 50,
  image: 100,
  imageVariations: 300,
  shortVideo: 500,
  premiumVideo: 1000,
  defaultText: 5,
};

/**
 * Map a metered feature tag (the `feature` column on AiUsage, e.g.
 * "research/market", "media-image") to a credit action. Prefix match wins so
 * new steps inherit the feature's price without a code change.
 */
const FEATURE_COST_PREFIXES: Array<[string, CreditAction]> = [
  ["media-video/premium", "premiumVideo"],
  ["media-video", "shortVideo"],
  ["media-image/variations", "imageVariations"],
  ["media-image", "image"],
  ["strategy", "strategy"],
  ["campaigns", "adCopy"],
  ["content/batch", "caption"],
  ["content", "caption"],
  ["ads/creative", "adCopy"],
  ["ideas", "idea"],
];

export function creditActionForFeature(feature: string): CreditAction {
  const tag = feature.trim().toLowerCase();
  for (const [prefix, action] of FEATURE_COST_PREFIXES) {
    if (tag === prefix || tag.startsWith(`${prefix}/`) || tag.startsWith(prefix)) {
      return action;
    }
  }
  return "defaultText";
}

export function creditCostForFeature(feature: string, step?: string | null): number {
  const combined = step ? `${feature}/${step}` : feature;
  return CREDIT_COSTS[creditActionForFeature(combined)];
}

// ─── Top-up packs (one-time credit buys, no plan change) ─────────────────────

export interface TopupPack {
  id: string;
  credits: number;
  priceCents: number;
  label: string;
}

export const TOPUP_PACKS: TopupPack[] = [
  { id: "topup-5000", credits: 5000, priceCents: 1500, label: "5,000 credits — $15" },
  { id: "topup-20000", credits: 20000, priceCents: 4000, label: "20,000 credits — $40" },
];

export function topupPackById(id: string): TopupPack | undefined {
  return TOPUP_PACKS.find((p) => p.id === id);
}

// ─── Rollover: unused credits carry forward, capped ──────────────────────────
// Cap = 2× monthly allocation, expires after 1 month. Prevents a workspace
// from banking 100k credits then hammering expensive media models at once.

export const ROLLOVER_MAX_MULTIPLE = 2;
export const ROLLOVER_MONTHS = 1;

export function rolloverCap(monthlyAllocation: number): number {
  if (!Number.isFinite(monthlyAllocation) || monthlyAllocation <= 0) return 0;
  return monthlyAllocation * ROLLOVER_MAX_MULTIPLE;
}

export function applyRollover(unused: number, monthlyAllocation: number): number {
  if (unused <= 0) return 0;
  return Math.min(Math.floor(unused), rolloverCap(monthlyAllocation));
}

/** Runtime shape of a credit-wallet status payload. */
export const CreditStatusSchema = z.object({
  balance: z.number().int().min(0),
  monthlyAllocation: z.number().int().min(0),
  usedThisPeriod: z.number().int().min(0),
  rolloverCredits: z.number().int().min(0),
  periodStart: z.string(),
  resetsAt: z.string(),
});
export type CreditStatus = z.infer<typeof CreditStatusSchema>;
