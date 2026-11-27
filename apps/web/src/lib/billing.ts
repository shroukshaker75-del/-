import { prisma } from "@ai-marketing-os/db";
import {
  DEFAULT_TIER,
  LIMIT_LABELS,
  PLAN_CATALOG,
  describeUsage,
  hasFeature,
  resolveEntitlements,
  UNLIMITED,
  type Entitlements,
  type FeatureKey,
  type LimitKey,
  type PlanTier,
  type UsageStatus,
} from "@ai-marketing-os/domain";

/**
 * The one door between a request and its plan.
 *
 * Every gate in the app goes through here, so there is no way to accidentally
 * check `subscription.status` in one route and `plan.tier` in another and get
 * two different answers. Three rules this module enforces:
 *
 *   1. No Subscription row means FREE, not "locked". A workspace created
 *      before billing existed must keep working.
 *   2. A past-due plan keeps its limits. We warn, we don't amputate — a failed
 *      card should never hide a business from its own data.
 *   3. Limits are read from the Plan row's JSON, falling back to the catalog,
 *      so tuning a cap is a data edit rather than a deploy.
 */

export interface PlanContext {
  entitlements: Entitlements;
  planId: string | null;
  subscriptionId: string | null;
  status: string | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  trialEndsAt: Date | null;
  hasCreemCustomer: boolean;
}

const FREE_CONTEXT: PlanContext = {
  entitlements: resolveEntitlements({ tier: DEFAULT_TIER }),
  planId: null,
  subscriptionId: null,
  status: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  trialEndsAt: null,
  hasCreemCustomer: false,
};

/**
 * Resolve an org's plan, tolerating a missing/incoherent row.
 *
 * A Subscription whose Plan was deleted, or whose JSON is garbage, resolves to
 * FREE rather than throwing — billing must never be able to 500 a data page.
 */
export async function getPlanContext(organizationId: string): Promise<PlanContext> {
  const subscription = await prisma.subscription
    .findUnique({
      where: { organizationId },
      include: { plan: true },
    })
    .catch((error) => {
      console.error("[billing] subscription lookup failed:", error);
      return null;
    });

  if (!subscription) return FREE_CONTEXT;

  // Automatic fallback to Free: a canceled subscription, or one whose paid
  // period has already ended, counts as FREE even if the downgrade webhook
  // hasn't arrived yet (or never will). Without this date check a workspace
  // whose subscription expired stays on paid limits forever.
  if (
    subscription.status === "CANCELED" ||
    (subscription.cancelAtPeriodEnd &&
      subscription.currentPeriodEnd &&
      subscription.currentPeriodEnd <= new Date())
  ) {
    return {
      entitlements: resolveEntitlements({ tier: DEFAULT_TIER, status: subscription.status }),
      planId: subscription.planId,
      subscriptionId: subscription.id,
      status: subscription.status,
      currentPeriodEnd: subscription.currentPeriodEnd,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      trialEndsAt: subscription.trialEndsAt,
      hasCreemCustomer: Boolean(subscription.creemCustomerId),
    };
  }

  return {
    entitlements: resolveEntitlements({
      tier: subscription.plan?.tier,
      limits: subscription.plan?.limits,
      features: subscription.plan?.features,
      status: subscription.status,
    }),
    planId: subscription.planId,
    subscriptionId: subscription.id,
    status: subscription.status,
    currentPeriodEnd: subscription.currentPeriodEnd,
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
    trialEndsAt: subscription.trialEndsAt,
    hasCreemCustomer: Boolean(subscription.creemCustomerId),
  };
}

// ─── Superadmin ─────────────────────────────────────────────────────────────

/**
 * Whether `userId` holds the account-wide superadmin role.
 *
 * The override is scoped to this function and the gates that call it. It is
 * deliberately NOT threaded through `resolveEntitlements`, which lives in the
 * domain package and is shared by the pricing UI: if superadmin-ness leaked
 * into the entitlement maths, the pricing page could start rendering "Unlimited"
 * for anyone whose data passed through the same function.
 *
 * One indexed primary-key read, cached briefly. The TTL exists because this
 * sits in the path of every gated write; being up to 30s stale after a role
 * change costs nothing compared to a lookup per request. Fails CLOSED on a
 * database error — a blip must not silently hand out unlimited entitlements.
 */
const SUPERADMIN_TTL_MS = 30_000;
const superadminCache = new Map<string, { until: number; value: boolean }>();

export async function isSuperadminUser(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;

  const cached = superadminCache.get(userId);
  if (cached && cached.until > Date.now()) return cached.value;

  let value = false;
  try {
    const row = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, suspendedAt: true },
    });
    value = row?.role === "SUPERADMIN" && !row.suspendedAt;
  } catch (error) {
    console.error("[billing] superadmin lookup failed:", error);
  }

  superadminCache.set(userId, { until: Date.now() + SUPERADMIN_TTL_MS, value });
  return value;
}

/** Drop the cached role lookups. Test seam, and used after a role change. */
export function clearSuperadminCache(): void {
  superadminCache.clear();
}

// ─── Caps ────────────────────────────────────────────────────────────────────

/**
 * Live counts for every capped resource.
 *
 * `workspaces` is the one cap that is NOT org-scoped — a workspace is an
 * Organization, and what you can run out of is how many you *own*. So it is
 * counted for `userId` (all their orgs) rather than for the current org. Every
 * other cap is org-scoped, matching the rest of the schema.
 */
export async function getUsageCounts(
  organizationId: string,
  userId?: string | null,
): Promise<Record<LimitKey, number>> {
  const monthStart = startOfCurrentMonth();

  const [brands, socialAccounts, seats, creditSpend, workspaces] = await Promise.all([
    prisma.brand.count({ where: { organizationId } }),
    // Disconnected accounts are tombstones left behind by a revoked token; they
    // shouldn't permanently consume a paid slot.
    prisma.socialAccount.count({ where: { organizationId, status: { not: "DISCONNECTED" } } }),
    prisma.userOrganization.count({ where: { organizationId } }),
    // Credits spent this period (ledger usage rows). Top-ups and rollover raise
    // the wallet balance; the meter shows burn against the plan allocation.
    prisma.aiCreditLedger
      .findMany({
        where: { organizationId, createdAt: { gte: monthStart }, reason: "usage" },
        select: { amount: true },
      })
      .then((rows) => rows.reduce((sum, r) => sum + Math.abs(Math.min(0, r.amount)), 0))
      .catch((error) => {
        console.error("[billing] credit spend lookup failed:", error);
        return 0;
      }),
    // Dev mode has no session, so there is no user to count orgs for. Report
    // 1 rather than 0: zero would make the "1 of 1 workspaces used" meter read
    // as untouched, and a gate would then let a second org through.
    userId
      ? prisma.userOrganization.count({ where: { userId } })
      : Promise.resolve(1),
  ]);

  return { workspaces, brands, socialAccounts, seats, aiCreditsMonthly: creditSpend };
}

function startOfCurrentMonth(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

/** Every capped resource as a meter-ready status, worst offenders first. */
export async function getUsageStatuses(
  organizationId: string,
  entitlements: Entitlements,
  userId?: string | null,
): Promise<UsageStatus[]> {
  const counts = await getUsageCounts(organizationId, userId);
  const statuses = (Object.keys(entitlements.limits) as LimitKey[])
    .map((key) => describeUsage(key, LIMIT_LABELS[key], counts[key], entitlements.limits[key]))
    .sort((a, b) => b.ratio - a.ratio);

  // A superadmin is not capped (see `checkWorkspaceCreation`), so meters are
  // rewritten to read as uncapped rather than left showing the plan's numbers.
  // Otherwise an admin with 15 workspaces on Free is shown "15 / 1" in red,
  // which reads as a quota breach for a limit that is not being enforced —
  // the UI would be reporting a rule the gates do not apply.
  if (!(await isSuperadminUser(userId))) return statuses;

  return statuses.map((status) => ({
    ...status,
    limit: UNLIMITED,
    unlimited: true,
    allowed: true,
    remaining: 0,
    ratio: 0,
    nearLimit: false,
  }));
}

// ─── Gates ───────────────────────────────────────────────────────────────────

export interface GateResult {
  allowed: boolean;
  reason?: string;
  limit?: number;
  current?: number;
  upgradeTo?: PlanTier;
}

const OK: GateResult = { allowed: true };

/** True when `usage + incoming` would exceed the cap. */
export function checkLimit(
  entitlements: Entitlements,
  key: LimitKey,
  current: number,
  incoming = 1,
): GateResult {
  const limit = entitlements.limits[key];
  if (limit === -1) return OK;
  const projected = current + incoming;
  if (projected > limit) {
    return {
      allowed: false,
      limit,
      current,
      upgradeTo: nextTier(entitlements.tier),
      reason: `You've used ${current} of ${limit} ${LIMIT_LABELS[key].toLowerCase()} on the ${entitlements.name} plan.`,
    };
  }
  return OK;
}

export function checkFeature(entitlements: Entitlements, feature: FeatureKey): GateResult {
  if (hasFeature(entitlements, feature)) return OK;
  return {
    allowed: false,
    upgradeTo: nextTier(entitlements.tier),
    reason: `${feature} is not included in the ${entitlements.name} plan.`,
  };
}

// ─── Account-level entitlements ──────────────────────────────────────────────
// The catalog sells "unlimited workspaces", which is an account-level promise
// made by an org-level subscription. Those two only reconcile one way: a paying
// user gets a paying workspace for every workspace they open. Otherwise Pro
// would advertise unlimited workspaces and hand out a Free one on click.
//
// So there are two views of a plan and both are needed:
//   • per-org    — the plan this workspace is on, what it may use.
//   • per-user   — the best plan the user holds anywhere, what they may create.
//
// Billing stays per-workspace (one Creem subscription each, which is how
// customers expect to be invoiced); it is the *plan tier* that is inherited.

const TIER_ORDER: PlanTier[] = ["FREE", "PRO", "GROWTH", "ENTERPRISE"];

function rank(tier: string): number {
  const index = TIER_ORDER.indexOf(tier as PlanTier);
  return index === -1 ? 0 : index;
}

/** Cheapest tier above `tier` that a gated user should be pointed at. */
function nextTier(tier: string): PlanTier {
  const next = TIER_ORDER[rank(tier) + 1];
  return next ?? "GROWTH";
}

export interface UserPlanContext {
  tier: PlanTier;
  planId: string | null;
  entitlements: Entitlements;
  /** How many orgs this user is a member of. */
  workspaceCount: number;
  /** True when the plan is inherited from a different, already-paid workspace. */
  inherited: boolean;
  sourceOrganizationId: string | null;
}

const NO_USER_PLAN: UserPlanContext = {
  tier: DEFAULT_TIER,
  planId: null,
  entitlements: resolveEntitlements({ tier: DEFAULT_TIER }),
  workspaceCount: 0,
  inherited: false,
  sourceOrganizationId: null,
};

/**
 * The best plan a user holds across all their workspaces.
 *
 * Only subscriptions that are actually paid count. A `CANCELED` or
 * `INCOMPLETE` row is skipped rather than counted as a tier, so an abandoned
 * Pro checkout can't grant Pro forever.
 */
export async function getUserPlanContext(userId: string | null): Promise<UserPlanContext> {
  if (!userId) return NO_USER_PLAN;

  const memberships = await prisma.userOrganization
    .findMany({
      where: { userId },
      select: {
        organizationId: true,
        organization: { select: { subscription: { include: { plan: true } } } },
      },
    })
    .catch((error) => {
      console.error("[billing] membership lookup failed:", error);
      return [];
    });

  let best: UserPlanContext = { ...NO_USER_PLAN, workspaceCount: memberships.length };

  for (const membership of memberships) {
    const subscription = membership.organization.subscription;
    if (!subscription?.plan) continue;
    if (!["ACTIVE", "TRIALING", "PAST_DUE"].includes(subscription.status)) continue;
    // A subscription scheduled to cancel whose period already ended is no
    // longer paid, even if the provider webhook hasn't downgraded it yet.
    if (
      subscription.cancelAtPeriodEnd &&
      subscription.currentPeriodEnd &&
      subscription.currentPeriodEnd <= new Date()
    ) {
      continue;
    }
    if (rank(subscription.plan.tier) <= rank(best.tier)) continue;

    best = {
      tier: subscription.plan.tier,
      planId: subscription.plan.id,
      entitlements: resolveEntitlements({
        tier: subscription.plan.tier,
        limits: subscription.plan.limits,
        features: subscription.plan.features,
        status: subscription.status,
      }),
      workspaceCount: memberships.length,
      inherited: true,
      sourceOrganizationId: membership.organizationId,
    };
  }

  // Nothing paid anywhere → the user is a Free user.
  return best;
}

/**
 * Whether this user may open another workspace, and on which plan.
 *
 * Dev mode has no session, so there is no user and nothing to bill. Returning
 * `{ allowed: true, planId: null }` there keeps local development from being
 * locked out of a flow that has no identity behind it.
 *
 * A superadmin is not capped: the whole point of the master account is to be
 * able to open a workspace for anyone, and making it hit the same 1-workspace
 * wall as a Free signup would defeat the purpose. Everything else about a
 * workspace still applies.
 */
export async function checkWorkspaceCreation(
  userId: string | null,
): Promise<GateResult & { planId: string | null; tier: PlanTier }> {
  if (!userId) {
    return { allowed: true, planId: null, tier: DEFAULT_TIER };
  }

  const context = await getUserPlanContext(userId);

  if (await isSuperadminUser(userId)) {
    return { allowed: true, planId: context.planId, tier: context.tier };
  }

  const gate = checkLimit(context.entitlements, "workspaces", context.workspaceCount, 1);
  return { ...gate, planId: context.planId, tier: context.tier };
}

/** The catalog, for the pricing page and for seeding. */
export { PLAN_CATALOG };

// ─── Social account cap ──────────────────────────────────────────────────────

/** How many live (non-disconnected) social accounts this org has. */
export async function countSocialAccounts(organizationId: string): Promise<number> {
  return prisma.socialAccount
    .count({ where: { organizationId, status: { not: "DISCONNECTED" } } })
    .catch((error) => {
      console.error("[billing] social account count failed:", error);
      return 0;
    });
}

/**
 * Is there room for one more connected social account?
 *
 * `existingAccountId` is the platform-side id of the account being connected.
 * Passing it makes a *reconnect* not consume a second slot: the row is already
 * counted in `current`, so without this a user at exactly their cap could
 * never refresh a token on an account they already had — the worst possible
 * bug for this gate, since it would lock them out of a working integration.
 *
 * `userId` is optional and only used for the superadmin override.
 *
 * `incomingCount` is how many rows the caller is about to write. Meta can
 * return several Pages (plus one Instagram account each) in a single connect,
 * so the cap has to be checked against the whole batch — otherwise one click
 * adds N rows and the workspace lands on "4 of 3".
 *
 * Passing `0` means "reconnect only": nothing new is created, so the check is
 * skipped entirely. That keeps a workspace that is already over the cap (from
 * before this gate existed) able to refresh its existing tokens.
 */
export async function checkSocialAccountSlot(
  organizationId: string,
  existingAccountId?: string | null,
  userId?: string | null,
  incomingCount?: number,
): Promise<GateResult> {
  if (incomingCount !== undefined && incomingCount <= 0) return OK;

  const [{ entitlements }, current] = await Promise.all([
    getPlanContext(organizationId),
    countSocialAccounts(organizationId),
  ]);

  if (await isSuperadminUser(userId)) return OK;

  // Reconnecting: this upsert replaces a row we already count, so the
  // projected total is unchanged rather than current + 1.
  const incoming =
    incomingCount !== undefined
      ? incomingCount
      : existingAccountId
        ? await prisma.socialAccount
            .count({
              where: { organizationId, accountId: existingAccountId, status: { not: "DISCONNECTED" } },
            })
            .then((n) => (n > 0 ? 0 : 1))
            .catch(() => 1)
        : 1;

  return checkLimit(entitlements, "socialAccounts", current, incoming);
}

/**
 * How much room is left on the social-account cap, for the "choose which Pages
 * to add" picker. `remaining` is `null` when the plan is unlimited (JSON has no
 * Infinity, so `null` is the wire-safe "no cap").
 */
export async function getSocialAccountCapacity(
  organizationId: string,
  userId?: string | null,
): Promise<{ current: number; limit: number; unlimited: boolean; remaining: number | null }> {
  const [{ entitlements }, current] = await Promise.all([
    getPlanContext(organizationId),
    countSocialAccounts(organizationId),
  ]);
  const limit = entitlements.limits.socialAccounts;

  // A superadmin bypasses the cap entirely, so the picker must not grey out
  // channels for them either.
  if (await isSuperadminUser(userId)) {
    return { current, limit, unlimited: true, remaining: null };
  }
  if (limit === -1) {
    return { current, limit, unlimited: true, remaining: null };
  }
  return { current, limit, unlimited: false, remaining: Math.max(0, limit - current) };
}
