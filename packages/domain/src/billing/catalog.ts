import { z } from "zod";

// ─── Billing catalog: the one place limits are defined ───────────────────────
// Every cap and flag the product enforces is declared here, once. The seed
// script, the entitlement checks and the /settings/plans UI all read this same
// object, so a number can never drift between "what we sell" and "what we
// enforce".
//
// Two kinds of limit, deliberately kept separate:
//   • caps  (LIMIT_KEYS)   — a count you can run out of. -1 means unlimited.
//   • flags (FEATURE_KEYS) — a capability that is simply on or off.
// Mixing them would force every call site to branch on "is this a number or a
// boolean", so they get separate maps instead.

export const PLAN_TIERS = ["FREE", "PRO", "GROWTH", "ENTERPRISE"] as const;
export type PlanTier = (typeof PLAN_TIERS)[number];

/** Sentinel meaning "this tier has no ceiling", not "zero allowed". */
export const UNLIMITED = -1;

export const LIMIT_KEYS = [
  "workspaces",
  "brands",
  "socialAccounts",
  "seats",
  "aiCreditsMonthly",
] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];

export const FEATURE_KEYS = [
  "attributionModels",
  "experiments",
  "creativeFatigue",
  "competitorMonitoring",
  "whiteLabel",
  "prioritySupport",
] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

export type PlanLimits = Record<LimitKey, number>;
export type PlanFeatures = Record<FeatureKey, boolean>;

export interface PlanDefinition {
  tier: PlanTier;
  name: string;
  description: string;
  priceCents: number;
  currency: string;
  interval: "month" | "year";
  /** Marketing bullets shown on the pricing card. */
  highlights: string[];
  limits: PlanLimits;
  features: PlanFeatures;
  sortOrder: number;
}

const _allFeaturesOn = (): PlanFeatures =>
  Object.fromEntries(FEATURE_KEYS.map((k) => [k, true])) as PlanFeatures;

/**
 * Seeded defaults. Deliberately conservative: the caps are set at the point
 * where the free tier stops being useful rather than at the point where it
 * starts costing real money, because a limit that blocks work converts far
 * worse than one that merely nags.
 */
export const PLAN_CATALOG: PlanDefinition[] = [
  {
    tier: "FREE",
    name: "Free",
    description: "Everything you need to run one business.",
    priceCents: 0,
    currency: "usd",
    interval: "month",
    highlights: [
      "1 workspace",
      "1 brand",
      "3 connected social accounts",
      "100 AI credits / month",
      "AI copy generation",
    ],
    limits: {
      workspaces: 1,
      brands: 1,
      socialAccounts: 3,
      seats: 1,
      aiCreditsMonthly: 100,
    },
    features: {
      attributionModels: false,
      experiments: false,
      creativeFatigue: false,
      competitorMonitoring: false,
      whiteLabel: false,
      prioritySupport: false,
    },
    sortOrder: 0,
  },
  {
    tier: "PRO",
    name: "Starter",
    description: "For solo founders getting started.",
    priceCents: 1999,
    currency: "usd",
    interval: "month",
    highlights: [
      "3 workspaces",
      "10 connected social accounts",
      "2,000 AI credits / month",
      "Content calendar & campaigns",
      "Attribution models",
    ],
    limits: {
      workspaces: 3,
      brands: 1,
      socialAccounts: 10,
      seats: 3,
      aiCreditsMonthly: 2000,
    },
    features: {
      attributionModels: true,
      experiments: false,
      creativeFatigue: false,
      competitorMonitoring: false,
      whiteLabel: false,
      prioritySupport: false,
    },
    sortOrder: 1,
  },
  {
    tier: "GROWTH",
    name: "Growth",
    description: "For growing businesses ready to scale.",
    priceCents: 4900,
    currency: "usd",
    interval: "month",
    highlights: [
      "Unlimited workspaces",
      "30 connected social accounts",
      "10,000 AI credits / month",
      "Unlimited campaigns & calendars",
      "Attribution models & experiments",
    ],
    limits: {
      workspaces: UNLIMITED,
      // NOT YET DELIVERABLE. `brands: UNLIMITED` is aspirational: Brand is
      // single-per-org by architecture (`api/business-brain/brand/route.ts`
      // upserts via findFirst), so no plan can actually grant a second brand
      // today. The marketing copy deliberately does not promise it. When
      // multi-brand lands, set this to a real number and re-add the bullet.
      brands: UNLIMITED,
      socialAccounts: 30,
      seats: 5,
      aiCreditsMonthly: 10000,
    },
    features: {
      attributionModels: true,
      experiments: true,
      creativeFatigue: true,
      competitorMonitoring: true,
      whiteLabel: false,
      prioritySupport: false,
    },
    sortOrder: 2,
  },
  {
    tier: "ENTERPRISE",
    name: "Enterprise",
    description: "Agencies and multi-brand teams with governance needs.",
    priceCents: 19900,
    currency: "usd",
    interval: "month",
    highlights: [
      "Everything in Growth",
      "100 social accounts",
      "30,000 AI credits / month",
      "White-label client portals",
      "Priority support",
    ],
    limits: {
      workspaces: UNLIMITED,
      brands: UNLIMITED,
      socialAccounts: 100,
      seats: UNLIMITED,
      aiCreditsMonthly: 30000,
    },
    features: {
      attributionModels: true,
      experiments: true,
      creativeFatigue: true,
      competitorMonitoring: true,
      whiteLabel: true,
      prioritySupport: true,
    },
    sortOrder: 3,
  },
];

/** Human labels for the pricing UI and for "you've hit your limit" copy. */
export const LIMIT_LABELS: Record<LimitKey, string> = {
  workspaces: "Workspaces",
  brands: "Brands",
  socialAccounts: "Social accounts",
  seats: "Seats",
  aiCreditsMonthly: "AI credits / month",
};

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  attributionModels: "Attribution models",
  experiments: "A/B experiments",
  creativeFatigue: "Creative fatigue alerts",
  competitorMonitoring: "Competitor monitoring",
  whiteLabel: "White-label client portal",
  prioritySupport: "Priority support",
};

export function planByTier(tier: string): PlanDefinition | undefined {
  return PLAN_CATALOG.find((p) => p.tier === tier);
}

/** The tier an org with no Subscription row is on. Absence is never a lockout. */
export const DEFAULT_TIER: PlanTier = "FREE";

/**
 * Whether `usage` is still allowed under `limit`. Unlimited passes always.
 *
 * Named `isUnderCap` rather than `isWithinLimit` because the domain package
 * already exports an unrelated `isWithinLimit` from `publishing/dispatch`
 * (publishing-rate-window check) and a bare re-export from the barrel would
 * be an ambiguous duplicate.
 */
export function isUnderCap(usage: number, limit: number): boolean {
  if (limit === UNLIMITED) return true;
  return usage < limit;
}

export function formatLimit(limit: number): string {
  return limit === UNLIMITED ? "Unlimited" : limit.toLocaleString("en-US");
}

export function formatPrice(priceCents: number, currency = "usd", interval: "month" | "year" = "month"): string {
  if (priceCents === 0) return "Free";
  const symbol = currency === "usd" ? "$" : `${currency.toUpperCase()} `;
  const amount = priceCents % 100 === 0 ? (priceCents / 100).toFixed(0) : (priceCents / 100).toFixed(2);
  return `${symbol}${amount}/${interval === "year" ? "yr" : "mo"}`;
}

/** Runtime shape of the limits/features JSON stored on a Plan row. */
export const PlanLimitsSchema = z.record(z.enum(LIMIT_KEYS), z.number().int());
export const PlanFeaturesSchema = z.record(z.enum(FEATURE_KEYS), z.boolean());
