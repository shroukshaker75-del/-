import { prisma } from "@ai-marketing-os/db";
import { readSessionUserId } from "@/server/auth/auth";

/**
 * The signed-in identity, and the account-wide role checks built on it.
 *
 * Every "is this person allowed to do X" question that is not workspace-scoped
 * resolves here, so there is exactly one place that reads the role and one
 * place that can grant it. Nothing else in the app compares against
 * "SUPERADMIN" as a string.
 */

export const SUPERADMIN = "SUPERADMIN";

export interface CurrentUser {
  id: string;
  name: string | null;
  email: string | null;
  image: string | null;
  role: string;
  lastLoginAt: Date | null;
}

/**
 * The signed-in user, or null.
 *
 * Returns null when signed out *and* when the session exists but its account
 * has since been deleted or suspended — see the `session` callback in
 * `auth.ts`. So a null here always means "do not trust this request".
 */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const { userId } = await readSessionUserId();
  if (!userId) return null;

  // A second lookup because `readSessionUserId` deliberately returns only the
  // id — the role must not come from the session cookie, it must come from the
  // row that is authoritative right now.
  const row = await prisma.user
    .findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
        role: true,
        suspendedAt: true,
        lastLoginAt: true,
      },
    })
    .catch((error: unknown) => {
      console.error("[session] user lookup failed:", error);
      return null;
    });

  if (!row || row.suspendedAt) return null;

  return {
    id: row.id,
    name: row.name,
    email: row.email,
    image: row.image,
    role: row.role,
    lastLoginAt: row.lastLoginAt,
  };
}

/** True when the caller holds the account-wide superadmin role. */
export function isSuperadmin(user: Pick<CurrentUser, "role"> | null | undefined): boolean {
  return user?.role === SUPERADMIN;
}

/**
 * Thrown by {@link requireUser} / {@link requireSuperadmin}. Carries the HTTP
 * status the route should return so callers do not each invent one.
 */
export class AuthError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

/**
 * Require a signed-in user, or throw a 401.
 *
 * Use in any route that touches user data. Unlike `resolveOrgContext`, this
 * never degrades to a dev-mode pass — there is no "no session but carry on"
 * branch, because a route that silently works unauthenticated in development
 * and 401s in production is the single most common way an auth control leaks.
 */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) {
    throw new AuthError(401, "AUTH_REQUIRED", "Sign in to continue.");
  }
  return user;
}

/** Require the superadmin role, or throw a 401/403. */
export async function requireSuperadmin(): Promise<CurrentUser> {
  const user = await requireUser();
  if (!isSuperadmin(user)) {
    // 403, not 404: the caller is authenticated and simply not allowed. A 404
    // here would be misleading, and these are internal admin routes rather
    // than a place where existence needs hiding.
    throw new AuthError(403, "FORBIDDEN", "Administrator access required.");
  }
  return user;
}

/** Render an {@link AuthError} as a route response. */
export function authErrorResponse(error: AuthError): Response {
  return Response.json({ error: error.code, message: error.message }, { status: error.status });
}
