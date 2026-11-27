import NextAuth from "next-auth";
import { authOptions } from "@/server/auth/auth";

/**
 * The NextAuth handler — every `/api/auth/*` route except the two of ours that
 * sit alongside it (`register`, `me`).
 *
 * This file being absent is why authentication was inert: `authOptions` was
 * fully configured and every call site read a session through
 * `getServerSession`, but there was no route to mount the handler on, so
 * `/api/auth/providers` and `/api/auth/callback/*` 404'd. `getServerSession`
 * swallowed the failure and returned "no user", which is exactly what dev mode
 * looks like — so the missing route was invisible until something actually
 * tried to sign in.
 *
 * Static siblings win over the catch-all in the App Router, so `/api/auth/register`
 * and `/api/auth/me` continue to resolve to their own handlers.
 */

const handler = NextAuth(authOptions);

export { handler as GET, handler as POST };
