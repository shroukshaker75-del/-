import { NextRequest } from "next/server";
import { readSessionUserId } from "@/lib/auth";
import { prisma } from "@ai-marketing-os/db";
import { computeAuthRequired } from "@/lib/auth-required";
import { describeError, toErrorBody } from "@/lib/error-guidance";

/**
 * Resolve the tenant (organizationId) for an API request.
 *
 * Security model (previously: any caller could name any tenant in a header):
 *   1. Authenticated session — the session is authoritative. The client may
 *      only *select among* the orgs the signed-in user actually belongs to
 *      (UserOrganization); an unrecognised id is a 403, never a fallback.
 *   2. No session — allowed only when auth is not required, which is the
 *      local dev case (Google OAuth is not configured). The client-supplied
 *      org must then be a real Organization row, so a guessed id cannot be
 *      used to read or create data for tenants that do not exist.
 *   3. Auth required but no session (production) — 401. Fail closed.
 *
 * `resolveOrganizationId` keeps its original `string | null` contract so the
 * ~100 existing call sites (which already turn `null` into a 403) are fixed
 * by this change without being rewritten.
 */

/**
 * True when sign-in is required.
 *
 * Dev stays opt-in via `AUTH_REQUIRED`, but production fails closed unless
 * `ALLOW_ANONYMOUS_DEV=true` is set explicitly. See `computeAuthRequired`.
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
  /** Session user id, or null in dev mode. */
  userId: string | null;
  /** "session" = validated against the signed session; "client" = dev fallback. */
  source: "session" | "client";
  devMode: boolean;
}

/** The org the caller *asked* for, from the header or the body. Never trusted. */
async function readRequestedOrgId(req: NextRequest): Promise<string | null> {
  const headerOrg = req.headers.get("x-organization-id")?.trim();
  if (headerOrg && headerOrg.length > 0) return headerOrg;

  try {
    const body = (await req.clone().json()) as { organizationId?: unknown };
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

  if (isAuthRequired()) {
    throw new OrgAccessError(401, "AUTH_REQUIRED", "Sign in to continue.");
  }

  // Dev mode (no OAuth configured locally). Preserve the original contract:
  // without an explicit org there is nothing to resolve.
  if (!requested) {
    throw new OrgAccessError(
      403,
      "ORG_REQUIRED",
      "Organization required (x-organization-id header or organizationId in body)",
    );
  }

  const exists = await prisma.organization.findUnique({
    where: { id: requested },
    select: { id: true },
  });
  if (!exists) {
    throw new OrgAccessError(404, "ORG_NOT_FOUND", "Organization not found.");
  }

  return { organizationId: requested, userId: null, source: "client", devMode: true };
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
   * The caller's workspace role, or null in dev mode (no session identity to
   * gate on). A null role means "membership unchecked, not unchecked-access":
   * the org itself was still validated as a real row by `resolveOrgContext`.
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

  // Dev mode (AUTH_REQUIRED=false, no session): there is no identity, so
  // there is nothing to rank. The org was still validated as a real row.
  // Production runs with AUTH_REQUIRED=true + sessions, where this branch
  // is unreachable because `resolveOrgContext` throws 401 first.
  if (!ctx.userId) {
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
