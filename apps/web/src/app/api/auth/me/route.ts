import { AuthError, authErrorResponse, getCurrentUser } from "@/server/auth/session";

/**
 * GET /api/auth/me — who am I.
 *
 * Returns the signed-in identity and whether the account-wide admin surface is
 * available to them. Does NOT include the password hash, the session token, or
 * any workspace ids: those are resolved per-request by the org resolver, and
 * putting them here would give a client-side cache a reason to hold them.
 */

export const runtime = "nodejs";

export async function GET() {
  let user;
  try {
    user = await getCurrentUser();
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    throw error;
  }

  if (!user) {
    return Response.json({ user: null }, { status: 200 });
  }

  return Response.json({
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      image: user.image,
      role: user.role,
      lastLoginAt: user.lastLoginAt,
    },
  });
}
