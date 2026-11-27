import { prisma } from "@ai-marketing-os/db";

import { DEFAULT_TIER, resolveEntitlements, type Entitlements } from "@ai-marketing-os/domain";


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
