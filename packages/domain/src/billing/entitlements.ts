import {
  DEFAULT_TIER,
  FEATURE_KEYS,
  LIMIT_KEYS,
  PLAN_CATALOG,
  UNLIMITED,
  isUnderCap,
  planByTier,
  type FeatureKey,
  type LimitKey,
  type PlanFeatures,
  type PlanLimits,
  type PlanTier,
} from "./catalog";

// ─── Resolved entitlements: what a given org may actually do right now ───────
// A Plan row on its own is not permission. The plan says what was bought; the
// subscription says whether it is currently paid up. This module combines the
// two into one object that call sites can read without knowing the difference
// between "not subscribed" and "not paid this month".

export interface Entitlements {
  tier: PlanTier;
  /** The plan actually in force (FREE when there is no subscription). */
  name: string;
  limits: PlanLimits;
  features: PlanFeatures;
  /**
   * False when a paid plan is PAST_DUE / UNPAID / CANCELED. Gates keep
   * working but the UI shows a past_due banner — we do not cut a business off
   * from its own data the moment a card expires.
   */
  inGoodStanding: boolean;
}

/** Statuses that still count as paid access. */
const GOOD_STATUSES = new Set(["ACTIVE", "TRIALING"]);

export function resolveEntitlements(args: {
  tier?: string | null;
  limits?: unknown;
  features?: unknown;
  status?: string | null;
}): Entitlements {
  const fallback = planByTier(DEFAULT_TIER)!;
  // `||`, not `??`: an empty-string tier is falsy but not nullish, so `??` would
  // let `""` through as the "plan" and every property read below would throw.
  const definition = (args.tier ? planByTier(args.tier) : undefined) ?? fallback;

  // Prefer the stored JSON (so a limit can be tuned per-deployment without a
  // code change) but fall back to the catalog for any key that is missing, so
  // adding a new limit key does not silently default to 0 on existing rows.
  const limits = mergeNumeric(args.limits, definition.limits);
  const features = mergeBoolean(args.features, definition.features);

  const status = args.status ?? null;
  const inGoodStanding = status === null ? true : GOOD_STATUSES.has(status);

  return {
    tier: definition.tier,
    name: definition.name,
    limits,
    features,
    inGoodStanding,
  };
}

function mergeNumeric(stored: unknown, fallback: PlanLimits): PlanLimits {
  const source = isRecord(stored) ? stored : {};
  const out = {} as PlanLimits;
  for (const key of LIMIT_KEYS) {
    const value = source[key];
    out[key] = typeof value === "number" && Number.isFinite(value) ? value : fallback[key];
  }
  return out;
}

function mergeBoolean(stored: unknown, fallback: PlanFeatures): PlanFeatures {
  const source = isRecord(stored) ? stored : {};
  const out = {} as PlanFeatures;
  for (const key of FEATURE_KEYS) {
    const value = source[key];
    out[key] = typeof value === "boolean" ? value : fallback[key];
  }
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ─── Gating helpers ──────────────────────────────────────────────────────────

export interface UsageStatus {
  key: LimitKey;
  label: string;
  current: number;
  limit: number;
  unlimited: boolean;
  allowed: boolean;
  remaining: number;
  /** 0–1, for the usage meter. */
  ratio: number;
  /** True once the user is close enough that the UI should warn them. */
  nearLimit: boolean;
}

export function describeUsage(
  key: LimitKey,
  label: string,
  current: number,
  limit: number,
): UsageStatus {
  const unlimited = limit === UNLIMITED;
  return {
    key,
    label,
    current,
    limit,
    unlimited,
    allowed: isUnderCap(current, limit),
    // -1 is meaningless as a count; report 0 so the UI shows "unlimited"
    // rather than a negative number of remaining items.
    remaining: unlimited ? 0 : Math.max(0, limit - current),
    ratio: unlimited || limit === 0 ? 0 : Math.min(1, current / limit),
    nearLimit: !unlimited && limit > 0 && current / limit >= 0.8,
  };
}

export function hasFeature(entitlements: Entitlements, feature: FeatureKey): boolean {
  return entitlements.features[feature] === true;
}

/** The catalog, re-exported so consumers need one import. */
export { PLAN_CATALOG, UNLIMITED, LIMIT_KEYS, FEATURE_KEYS, DEFAULT_TIER };
