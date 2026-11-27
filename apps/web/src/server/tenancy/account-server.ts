import { readSessionUserId } from "@/server/auth/auth";
import { prisma } from "@ai-marketing-os/db";
import { getDefaultOrgId } from "@/features/workspace/contracts/constants";
import type { AccountState, AccountUser, AccountOrg } from "@/features/workspace/contracts/account";

/**
 * Resolves the account shell state (signed-in user + workspaces + active one).
 *
 * Lives here rather than inside GET /api/account so there is exactly one
 * implementation: the dashboard layout calls it during SSR to render the
 * sidebar with real data on the first paint, and the route handler serves the
 * same payload to client-side refreshes. The two can no longer drift.
 *
 * `requestedOrg` is the caller's hint for which workspace is active (the
 * `x-organization-id` header from the client, or the persisted cookie when
 * rendering server-side). It is only honored when the org actually exists.
 */
export async function resolveAccountState(
  requestedOrg: string | null,
): Promise<AccountState> {
  const { userId: sessionUserId } = await readSessionUserId();

  let user: AccountUser | null = null;

  if (sessionUserId) {
    // Read the real row. This used to hardcode name/email/image to null, which
    // was fine while only Google sign-in existed and the shell only ever needed
    // an id. Now that there are real password accounts, the header has to show
    // who is actually signed in and the role has to drive the admin link.
    //
    // `suspendedAt` is honoured: a suspended user holding a still-valid session
    // cookie gets the signed-out shell rather than a populated one.
    const row = await prisma.user
      .findUnique({
        where: { id: sessionUserId },
        select: { id: true, name: true, email: true, image: true, role: true, suspendedAt: true },
      })
      .catch((error) => {
        console.error("resolveAccountState: user lookup failed:", error);
        return null;
      });

    user = row && !row.suspendedAt ? { ...row } : null;
  }

  // Membership createdAt, kept alongside each org so the final ordering doesn't
  // need a second lookup per row.
  const membershipByOrg = new Map<string, { createdAt: Date; role: string | null }>();
  let orgs: AccountOrg[];

  if (user) {
    const memberships = await prisma.userOrganization.findMany({
      where: { userId: user.id },
      include: { organization: true },
      take: 50,
    });
    for (const m of memberships) {
      membershipByOrg.set(m.organizationId, {
        createdAt: m.createdAt,
        role: m.role,
      });
    }
    const rows = await prisma.organization.findMany({
      where: { id: { in: memberships.map((m) => m.organizationId) } },
      include: { businessBrain: true },
      take: 50,
    });
    orgs = rows
      .map((o) => {
        const membership = membershipByOrg.get(o.id);
        return {
          id: o.id,
          name: o.name,
          slug: o.slug,
          logoUrl: o.logoUrl,
          businessName: o.businessBrain?.businessName ?? o.name,
          brainId: o.businessBrain?.id ?? null,
          onboardingComplete: Boolean(o.businessBrain?.onboardingCompletedAt),
          role: membership?.role ?? null,
          current: false,
          createdAt: membership?.createdAt ?? new Date(0),
        };
      })
      // Newest membership first, matching the previous find()-based ordering.
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map(({ createdAt: _createdAt, ...org }) => org);
  } else { orgs = []; }

  let current =
    orgs.find((o) => o.id === requestedOrg) ??
    orgs.find((o) => o.id === getDefaultOrgId()) ??
    orgs[0] ??
    null;

  orgs = orgs.map((o) => ({ ...o, current: o.id === current?.id }));
  if (current) current = { ...current, current: true };

  return { user, devMode: !user, organizations: orgs, current };
}
