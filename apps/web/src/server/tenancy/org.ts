import { readJson } from "@/server/http/body";
import { isWorkerPath, validWorkerSecret } from "@ai-marketing-os/domain/server";
import { NextRequest } from "next/server";
import { readSessionUserId } from "@/server/auth/auth";
import { prisma } from "@ai-marketing-os/db";
import { computeAuthRequired } from "@/server/auth/auth-required";
import { describeError, toErrorBody } from "@/shared/errors/guidance";

/** Mandatory browser sessions or separately authenticated, allowlisted workers.
 * Organization hints select an existing membership; they never grant access.
 */
export function isAuthRequired(): boolean {
  return computeAuthRequired();
}

/** A tenant/authorization failure with the HTTP status the route should use. */
export class OrgAccessError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "OrgAccessError";
  }
}

export interface OrgContext {
  organizationId: string;
  /** Session user id, or null for authenticated machine generation. */
  userId: string | null;
  /** Browser session or separately authenticated machine principal. */
  source: "session" | "worker";
  devMode: boolean;
}

/** The org the caller *asked* for, from the header or the body. Never trusted. */
async function readRequestedOrgId(req: NextRequest): Promise<string | null> {
  const headerOrg = req.headers.get("x-organization-id")?.trim() || req.cookies.get("amos-active-org")?.value;
  if (headerOrg && headerOrg.length > 0) return headerOrg;

  try {
    const body = (await readJson(req.clone())) as { organizationId?: unknown };
    if (
      typeof body.organizationId === "string" &&
      body.organizationId.trim().length > 0
    ) {
      return body.organizationId.trim();
    }
  } catch {
    // Body not JSON or missing — no org from body.
  }

  return null;
}

/**
 * Read the session without ever letting a session failure widen access.
 *
 * Returns `unavailable: true` when the session could not be read at all
 * (missing NEXTAUTH_SECRET, unreachable session store, …). Callers must treat
 * that as "no session" in dev and as a hard 401 when auth is required.
 */
async function readSession(): Promise<{
  userId: string | null;
  unavailable: boolean;
}> {
  return readSessionUserId();
}

/**
 * Resolve the caller's tenant, or throw an {@link OrgAccessError} carrying the
 * status and machine code the route should surface. Prefer this in new routes;
 * `resolveOrganizationId` is the null-returning wrapper for legacy call sites.
 */
export async function resolveOrgContext(req: NextRequest): Promise<OrgContext> {
  const requested = await readRequestedOrgId(req);
  if (req.headers.has("x-worker-secret")) {
    if (!validWorkerSecret(req.headers.get("x-worker-secret")) || !isWorkerPath(req.nextUrl.pathname)) throw new OrgAccessError(401, "WORKER_FORBIDDEN", "Worker request refused.");
    if (!requested) throw new OrgAccessError(403, "ORG_REQUIRED", "Organization required.");
    const org = await prisma.organization.findUnique({ where: { id: requested }, select: { id: true, businessBrain: { select: { id: true } } } });
    if (!org?.businessBrain) throw new OrgAccessError(403, "ORG_FORBIDDEN", "Organization unavailable.");
    const body = await readJson(req.clone()).catch(() => ({})) as { businessBrainId?: string };
    if (body.businessBrainId && body.businessBrainId !== org.businessBrain.id) throw new OrgAccessError(403, "ORG_FORBIDDEN", "Business brain mismatch.");
    return { organizationId: requested, userId: null, source: "worker", devMode: false };
  }
  const { userId, unavailable } = await readSession();

  if (unavailable && isAuthRequired()) {
    throw new OrgAccessError(401, "AUTH_UNAVAILABLE", "Sign in to continue.");
  }

  if (userId) {
    if (requested) {
      // The client may switch workspaces, but only to a workspace it owns.
      const membership = await prisma.userOrganization.findUnique({
        where: { userId_organizationId: { userId, organizationId: requested } },
        select: { organizationId: true },
      });
      if (!membership) {
        throw new OrgAccessError(
          403,
          "ORG_FORBIDDEN",
          "You do not have access to this organization.",
        );
      }
      return { organizationId: requested, userId, source: "session", devMode: false };
    }

    const membership = await prisma.userOrganization.findFirst({
      where: { userId },
      orderBy: { createdAt: "asc" },
      select: { organizationId: true },
    });
    if (!membership) {
      throw new OrgAccessError(
        403,
        "NO_ORGANIZATION",
        "Your account is not attached to an organization.",
      );
    }
    return {
      organizationId: membership.organizationId,
      userId,
      source: "session",
      devMode: false,
    };
  }

  throw new OrgAccessError(401, "AUTH_REQUIRED", "Sign in to continue.");
}

/**
 * Legacy helper: same resolution, but failures collapse to `null` so the
 * existing `if (!organizationId) return 403` call sites keep working. Routes
 * that want the precise status/code should call `resolveOrgContext`.
 */
export async function resolveOrganizationId(req: NextRequest): Promise<string | null> {
  try {
    return (await resolveOrgContext(req)).organizationId;
  } catch (error) {
    if (error instanceof OrgAccessError) return null;
    throw error;
  }
}

/** Shape an {@link OrgAccessError} into the route's JSON error response. */
export function orgErrorResponse(error: OrgAccessError): Response {
  return Response.json(
    toErrorBody(describeError(error.code, error.message, { status: error.status })),
    { status: error.status },
  );
}

// ─── Workspace roles ─────────────────────────────────────────────────────────
// `OrganizationRole` in the Prisma schema: OWNER > ADMIN > MEMBER. Account-wide
// `User.role` (incl. SUPERADMIN) is deliberately NOT consulted here: SUPERADMIN
// reaches outside a single tenant only through the admin routes (see
// `requireSuperadmin`), never as a bypass on tenant data — tenant isolation
// stays absolute and the cross-tenant matrix can assert it.

/** Workspace role, weakest to strongest. */
export type OrgRole = "OWNER" | "ADMIN" | "MEMBER";

const ROLE_RANK: Record<OrgRole, number> = { MEMBER: 1, ADMIN: 2, OWNER: 3 };

/** Pure rank comparison — unit-tested, no database needed. */
export function roleSatisfies(role: OrgRole, minimum: OrgRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}

export interface OrgContextWithRole extends OrgContext {
  /**
   * Current membership role; null is reserved for an authenticated machine.
   */
  role: OrgRole | null;
}

/**
 * Resolve the caller's tenant AND enforce a minimum workspace role.
 *
 * Fails closed: unknown membership, insufficient role, or missing session
 * when auth is required all throw {@link OrgAccessError} (401/403) — never
 * null, never a fallback org. Prefer this in every route that mutates data
 * or performs a privileged action; `resolveOrganizationId` remains for
 * read-only routes where any member may look.
 */
export async function requireOrg(
  req: NextRequest,
  opts: { minRole?: OrgRole } = {},
): Promise<OrgContextWithRole> {
  const ctx = await resolveOrgContext(req);
  const minimum = opts.minRole ?? "MEMBER";

  // A machine principal may generate as MEMBER but cannot gain elevated roles.
  if (!ctx.userId) {
    if (minimum !== "MEMBER") throw new OrgAccessError(403, "ROLE_FORBIDDEN", "Human authorization required.");
    return { ...ctx, role: null };
  }

  const membership = await prisma.userOrganization.findUnique({
    where: { userId_organizationId: { userId: ctx.userId, organizationId: ctx.organizationId } },
    select: { role: true },
  });
  if (!membership) {
    // Belt and suspenders: `resolveOrgContext` already verified membership
    // for session callers, so reaching here means the row vanished mid-flight
    // (or the account was removed). Refuse, never proceed unchecked.
    throw new OrgAccessError(
      403,
      "ORG_FORBIDDEN",
      "You do not have access to this organization.",
    );
  }

  const role = membership.role as OrgRole;
  if (!roleSatisfies(role, minimum)) {
    throw new OrgAccessError(
      403,
      "ROLE_FORBIDDEN",
      `This action requires the ${minimum} role or above.`,
    );
  }
  return { ...ctx, role };
}
