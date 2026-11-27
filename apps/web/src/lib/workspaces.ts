import { prisma } from "@ai-marketing-os/db";

/**
 * Creating a workspace — which is how this product models "one brand".
 *
 * The schema is deliberately one-brand-per-workspace: `Brand` requires a
 * `businessBrainId`, and `BusinessBrain` is a 1:1 relation on `Organization`.
 * Everything downstream (calendar, CRM, campaigns, ad accounts) is scoped to an
 * organizationId, so a second brand means a second workspace rather than a
 * second Brand row inside the same one — otherwise every one of those tables
 * would need a brand discriminator threaded through it.
 *
 * So: a user who wants three brands owns three workspaces and switches between
 * them. That is also exactly what the plan catalog sells ("unlimited
 * workspaces"), and the account already resolves a workspace list for the
 * sidebar. The user-facing noun is "brand"; the internal one is "workspace".
 */

/** Words that cannot start a slug. */
const RESERVED = new Set([
  "api", "app", "apps", "admin", "account", "auth", "login", "logout", "signup",
  "signin", "sign-in", "sign-up", "onboarding", "settings", "dashboard",
  "billing", "plans", "pricing", "support", "help", "about", "terms",
  "privacy", "legal", "www", "mail", "static", "public", "assets", "images",
  "p", "d", "s", "lp", "new", "edit", "delete", "workspace", "workspaces",
  "brand", "brands", "user", "users", "root", "null", "undefined", "test",
]);

export interface CreateWorkspaceResult {
  workspaceId: string;
  slug: string;
  name: string;
}

/**
 * Turn a display name into a URL-safe, unique, non-reserved slug.
 *
 * Uniqueness is enforced by the database's unique index on `Organization.slug`,
 * so collisions are resolved by appending a suffix and re-checking rather than
 * by trusting a probabilistic check that two simultaneous signups can both
 * pass. The unique index is still the real guarantee.
 */
async function uniqueSlug(name: string): Promise<string> {
  const base =
    name
      .toLowerCase()
      .normalize("NFKD")
      // Strip accents so "Café Brand" and "Cafe Brand" don't diverge.
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "workspace";

  const safe = RESERVED.has(base) ? `${base}-brand` : base;

  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = attempt === 0 ? safe : `${safe}-${attempt + 1}`;
    const clash = await prisma.organization.findUnique({
      where: { slug: candidate },
      select: { id: true },
    });
    if (!clash) return candidate;
  }

  // Astronomically unlikely after 8 attempts; fall back to something unique.
  return `${safe}-${Date.now().toString(36)}`;
}

/**
 * Create a workspace and attach `userId` to it as OWNER.
 *
 * Also creates the `BusinessBrain` and an in-progress `OnboardingSession`, so
 * every caller gets a workspace that is immediately usable. Doing that here
 * rather than in each route is the point: signup and "add another brand" are
 * two different flows that must produce an identical workspace, and when they
 * were separate implementations they drifted.
 *
 * New workspaces are put on the FREE plan explicitly rather than left with no
 * Subscription row. Absence-means-FREE is the right *read* rule (an org created
 * before billing must keep working), but for a row we are creating right now
 * writing it explicitly means the billing page has a real plan name to show and
 * the Creem webhook has a subscription to attach a customer to. If the FREE
 * plan row is missing the workspace is still created — a missing plan must
 * never block someone from signing up.
 *
 * `planId` overrides the FREE backfill, which is how a paying user gets their
 * tier on each new brand (`checkWorkspaceCreation` returns the best plan they
 * already hold).
 *
 * Deliberately not one big transaction: after the Organization row exists, a
 * failure leaves a usable-but-unbrained workspace rather than nothing at all,
 * because the brain, the onboarding session and billing are all recoverable
 * and a missing workspace is not.
 */
export async function createWorkspaceForUser(
  userId: string,
  name: string,
  options: { role?: "OWNER" | "ADMIN" | "MEMBER"; planId?: string | null } = {},
): Promise<CreateWorkspaceResult> {
  const { role = "OWNER", planId } = options;
  const trimmed = name.trim().slice(0, 120) || "My business";
  const slug = await uniqueSlug(trimmed);

  const workspace = await prisma.organization.create({
    data: {
      name: trimmed,
      slug,
      users: { create: { userId, role } },
    },
    select: { id: true, slug: true, name: true },
  });

  const workspaceId = workspace.id;

  // Independent of each other, so one failure does not skip the other.
  await prisma.businessBrain
    .create({
      data: {
        organizationId: workspaceId,
        businessName: trimmed,
        industry: "",
        country: "",
        city: "",
      },
    })
    .catch((error: unknown) => {
      console.error("[workspace] business brain create failed:", error);
    });

  await prisma.onboardingSession
    .create({
      data: {
        organizationId: workspaceId,
        status: "IN_PROGRESS",
        currentStep: 0,
        completedSteps: 0,
      },
    })
    .catch((error: unknown) => {
      console.error("[workspace] onboarding session create failed:", error);
    });

  let subscriptionPlanId = planId ?? null;
  if (!subscriptionPlanId) {
    const freePlan = await prisma.plan
      .findUnique({ where: { tier: "FREE" }, select: { id: true } })
      .catch((error: unknown) => {
        console.error("[workspace] FREE plan lookup failed:", error);
        return null;
      });
    subscriptionPlanId = freePlan?.id ?? null;
  }

  if (subscriptionPlanId) {
    await prisma.subscription
      .create({
        data: { organizationId: workspaceId, planId: subscriptionPlanId, status: "ACTIVE" },
      })
      .catch((error: unknown) => {
        // Non-fatal: absence-means-FREE keeps the workspace usable.
        console.error("[workspace] subscription create failed:", error);
      });
  } else {
    console.warn("[workspace] no plan row available — workspace created without a subscription");
  }

  return { workspaceId, slug: workspace.slug, name: workspace.name };
}
