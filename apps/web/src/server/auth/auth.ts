import { unstable_rethrow } from "next/navigation";
import { NextRequest } from "next/server";
import { checkRateLimit } from "@/server/security/rate-limit";
import type { NextAuthOptions } from "next-auth";
import { getServerSession } from "next-auth";
import Google from "next-auth/providers/google";
import GitHub from "next-auth/providers/github";
import Facebook from "next-auth/providers/facebook";
import AzureAD from "next-auth/providers/azure-ad";
import LinkedIn from "next-auth/providers/linkedin";
import Twitter from "next-auth/providers/twitter";
import Apple from "next-auth/providers/apple";
import Credentials from "next-auth/providers/credentials";
import { PrismaAdapter } from "@next-auth/prisma-adapter";
import { prisma, findCredentialsUser } from "@ai-marketing-os/db";
import { equalizeTiming, verifyPassword } from "@/server/auth/password";

/**
 * Auth configuration.
 *
 * Two sign-in paths, one session:
 *   • Credentials — email + password. Passwords are bcrypt-hashed and only ever
 *     read through `findCredentialsUser`, the one projection that carries the
 *     hash (see packages/db/src/index.ts).
 *   • OAuth       — Google, GitHub, Facebook, Microsoft (Entra ID), LinkedIn,
 *     X, Apple, each enabled only when its env keys are set. New OAuth users
 *     are linked via the Prisma adapter's Account table.
 *
 * Both produce the same kind of session, so everything downstream (org
 * resolution, billing, the dashboard shell) is provider-agnostic.
 */

/**
 * OAuth providers are only offered when actually configured.
 *
 * A provider registered with empty credentials renders a "Continue with …"
 * button that fails on click with an opaque error. In local dev, where the
 * OAuth env vars are usually blank, that is the *default* experience — so
 * each provider is omitted entirely unless its keys are present, and the
 * sign-in / sign-up pages render buttons only for the enabled set.
 *
 * Per-provider setup (authorised redirect URI is always
 * `{NEXTAUTH_URL}/api/auth/callback/<id>`):
 *   google    → Google Cloud Console → APIs & Services → Credentials
 *               (OAuth client ID, Web application).
 *   github    → GitHub → Settings → Developer settings → OAuth Apps.
 *   facebook  → developers.facebook.com → My Apps → Facebook Login.
 *   azure-ad  → Microsoft Entra admin center → App registrations
 *               ("Microsoft" button; tenant defaults to `common`, override
 *               with AZURE_AD_TENANT_ID for single-tenant apps).
 *   linkedin  → developer.linkedin.com → Create app → "Sign In with LinkedIn".
 *   twitter   → developer.x.com → Projects & Apps (OAuth 1.0a: API Key +
 *               API Secret; enable "Request email address" under app
 *               permissions, otherwise new users have no email and sign-up
 *               cannot complete — shown as "X").
 *   apple     → developer.apple.com → Services ID ("Sign in with Apple") plus
 *               a pre-generated client-secret JWT (APPLE_SECRET); see
 *               https://bal.so/apple-gen-secret for generating it.
 */
function hasPair(id: string, secret: string): boolean {
  return Boolean(process.env[id]?.trim() && process.env[secret]?.trim());
}

const googleEnabled = hasPair("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET");
const githubEnabled = hasPair("GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET");
const facebookEnabled = hasPair("FACEBOOK_CLIENT_ID", "FACEBOOK_CLIENT_SECRET");
const microsoftEnabled = hasPair("AZURE_AD_CLIENT_ID", "AZURE_AD_CLIENT_SECRET");
const linkedinEnabled = hasPair("LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET");
const xEnabled = hasPair("TWITTER_CLIENT_ID", "TWITTER_CLIENT_SECRET");
const appleEnabled = hasPair("APPLE_ID", "APPLE_SECRET");

export type OAuthProviderId =
  | "google"
  | "github"
  | "facebook"
  | "azure-ad"
  | "linkedin"
  | "twitter"
  | "apple";

export interface EnabledOAuthProvider {
  id: OAuthProviderId;
  /** Button label, e.g. "Microsoft" (provider id is "azure-ad"). */
  label: string;
}

/** Providers with valid credentials, in button order. Server-only. */
export function getEnabledOAuthProviders(): EnabledOAuthProvider[] {
  const list: EnabledOAuthProvider[] = [];
  if (googleEnabled) list.push({ id: "google", label: "Google" });
  if (githubEnabled) list.push({ id: "github", label: "GitHub" });
  if (facebookEnabled) list.push({ id: "facebook", label: "Facebook" });
  if (microsoftEnabled) list.push({ id: "azure-ad", label: "Microsoft" });
  if (linkedinEnabled) list.push({ id: "linkedin", label: "LinkedIn" });
  if (xEnabled) list.push({ id: "twitter", label: "X" });
  if (appleEnabled) list.push({ id: "apple", label: "Apple" });
  return list;
}

/**
 * Why the session strategy is `jwt` even though sessions are revocable.
 *
 * NextAuth v4 refuses the Credentials provider unless the strategy is `jwt`
 * ("CALLBACK_CREDENTIALS_JWT_ERROR"), so email+password and database sessions
 * are mutually exclusive. Database sessions would mean hand-rolling the
 * `next-auth.session-token` cookie and the Session row to get revocability —
 * reimplementing NextAuth internals that then have to be kept in step with
 * upgrades.
 *
 * The `jwt` strategy is used instead, and revocability is kept on our own
 * terms: the `session` callback below reads the User row on every request
 * anyway, so checking it against `User.sessionsValidAfter` costs nothing extra
 * and makes a signed-out cookie worthless immediately. The result is
 * server-side revocation with none of NextAuth's private surface.
 */
export const authOptions: NextAuthOptions = {
  adapter: PrismaAdapter(prisma),
  session: {
    strategy: "jwt",
    // 24-hour lifetime: the user signs in again daily.
    // updateAge == maxAge means no sliding extension — the JWT expires 24h
    // after issue even for active users.
    maxAge: 24 * 60 * 60,
    updateAge: 24 * 60 * 60,
  },
  pages: {
    signIn: "/login",
    // NextAuth's built-in error page dumps raw error codes. The app has its own
    // so a failed sign-in lands somewhere that looks like the product.
    error: "/login",
  },
  providers: [
    Credentials({
      id: "credentials",
      name: "Email and password",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      /**
       * Verify an email + password pair.
       *
       * Returns the Prisma user shape NextAuth expects, or `null` to reject.
       * Every rejection path is deliberately indistinguishable from the outside:
       * a missing user, a Google-only user, a wrong password and a suspended
       * account all end in `null`, and the missing-user path additionally burns
       * a comparable amount of CPU. Otherwise the response time alone tells an
       * attacker which email addresses are registered.
       *
       * Never log the password, not even on failure. Logging the email is fine
       * (it is already in the request) but the hash is not, and neither is the
       * password.
       */
      async authorize(credentials, request) {
        const email = typeof credentials?.email === "string" ? credentials.email.trim() : "";
        const limiterRequest = new NextRequest("http://localhost/api/auth/callback/credentials", { headers: request.headers as Record<string,string> });
        if (!(await checkRateLimit("AUTH", limiterRequest)).allowed) return null;
        const password = typeof credentials?.password === "string" ? credentials.password : "";

        if (!email || !password) {
          await equalizeTiming();
          return null;
        }

        const user = await findCredentialsUser(email);

        if (!user) {
          // No password on file (never signed up with one — e.g. Google-only),
          // or no such account. Spend the same time as a real comparison.
          await equalizeTiming();
          return null;
        }

        const ok = await verifyPassword(password, user.passwordHash);
        if (!ok) return null;

        if (user.suspendedAt) {
          console.warn("[auth] rejected sign-in for suspended account:", user.id);
          return null;
        }

        // Best-effort audit stamp. A failure here must not block a valid
        // sign-in, so it is swallowed.
        prisma.user
          .update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
          .catch((error: unknown) => {
            console.error("[auth] lastLoginAt update failed:", error);
          });

        return { id: user.id, email: user.email, name: null, image: null };
      },
    }),
    ...(googleEnabled
      ? [
          Google({
            clientId: process.env.GOOGLE_CLIENT_ID as string,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
            // Outbound calls to Google (token exchange, profile) use a 3.5s
            // timeout by default — too tight on slow/flaky networks, where the
            // callback then fails with OAuthCallback and the user silently
            // lands back on the login page. 15s still fails fast on a real
            // outage but survives a slow handshake.
            httpOptions: { timeout: 15000 },
          }),
        ]
      : []),
    ...(githubEnabled
      ? [
          GitHub({
            clientId: process.env.GITHUB_CLIENT_ID as string,
            clientSecret: process.env.GITHUB_CLIENT_SECRET as string,
            httpOptions: { timeout: 15000 },
          }),
        ]
      : []),
    ...(facebookEnabled
      ? [
          Facebook({
            clientId: process.env.FACEBOOK_CLIENT_ID as string,
            clientSecret: process.env.FACEBOOK_CLIENT_SECRET as string,
            httpOptions: { timeout: 15000 },
          }),
        ]
      : []),
    ...(microsoftEnabled
      ? [
          AzureAD({
            clientId: process.env.AZURE_AD_CLIENT_ID as string,
            clientSecret: process.env.AZURE_AD_CLIENT_SECRET as string,
            tenantId: process.env.AZURE_AD_TENANT_ID?.trim() || "common",
            httpOptions: { timeout: 15000 },
          }),
        ]
      : []),
    ...(linkedinEnabled
      ? [
          LinkedIn({
            clientId: process.env.LINKEDIN_CLIENT_ID as string,
            clientSecret: process.env.LINKEDIN_CLIENT_SECRET as string,
            httpOptions: { timeout: 15000 },
          }),
        ]
      : []),
    ...(xEnabled
      ? [
          Twitter({
            clientId: process.env.TWITTER_CLIENT_ID as string,
            clientSecret: process.env.TWITTER_CLIENT_SECRET as string,
            httpOptions: { timeout: 15000 },
          }),
        ]
      : []),
    ...(appleEnabled
      ? [
          Apple({
            clientId: process.env.APPLE_ID as string,
            clientSecret: process.env.APPLE_SECRET as string,
          }),
        ]
      : []),
  ],
  callbacks: {
    /**
     * Put the app's user id (and role) on the session, and enforce revocation.
     *
     * Under the `jwt` strategy the id arrives as `token.sub` rather than a
     * `user` argument. Everything authoritative is then re-read from the
     * database on every call, which is the whole reason this is safe: the token
     * only proves *that* a session was issued, never *what* it is allowed to do
     * now. Three things are checked against the live row:
     *
     *   • `suspendedAt`   — a suspension takes effect on the next request.
     *   • the row exists  — a deleted account cannot keep using its cookie.
     *   • `sessionsValidAfter` — a session issued before this instant is
     *     rejected, which is what makes sign-out and suspension real
     *     revocations rather than just a cleared cookie.
     *
     * The cost is one indexed primary-key read per request, which is much
     * cheaper than the authorization bugs a token-trusted role would cause.
     */
    async session({ session, token }) {
      const userId = token.sub;
      if (!userId) {
        session.user = null;
        return session;
      }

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
            sessionsValidAfter: true,
          },
        })
        .catch((error: unknown) => {
          console.error("[auth] session user lookup failed:", error);
          return null;
        });

      // Fail CLOSED. A missing row, a database error, or a suspended account
      // all produce a session with no user, so every caller sees "signed out"
      // rather than a dangling id it might trust.
      if (!row || row.suspendedAt) {
        session.user = null;
        return session;
      }

      // Revocation cutoff. `iat` is seconds since the epoch; the column is a
      // timestamp. Compared strictly-less-than so a session issued in the same
      // second as the cutoff survives — a user who signs in and out again
      // immediately must not be locked out by their own new login.
      //
      // Narrowed to a number explicitly rather than relying on the truthiness
      // guard: `iat` is typed as a JWT claim (`unknown` on the index signature),
      // so arithmetic on it needs the type to actually be narrowed.
      const issuedAt = typeof token.iat === "number" ? token.iat * 1000 : null;

      if (row.sessionsValidAfter && issuedAt !== null && issuedAt < row.sessionsValidAfter.getTime()) {
        session.user = null;
        return session;
      }

      // Assign the whole object rather than mutating fields. `session.user` is
      // declared nullable, and property-level narrowing does not survive the
      // `= null` assignments in the branches above.
      session.user = {
        id: row.id,
        name: row.name,
        email: row.email,
        image: row.image,
        role: row.role,
      };

      return session;
    },
  },
  events: {
    /**
     * Revoke server-side on sign-out.
     *
     * Hooking the event rather than the client's sign-out call means a session
     * is invalidated no matter where the sign-out was initiated from, and it
     * cannot be forgotten by adding another logout button later.
     *
     * Without this, "sign out" would only clear the cookie — a copy of it would
     * remain valid for up to 24 hours.
     */
    async signOut({ token }) {
      const userId = token?.sub;
      if (!userId) return;
      await revokeSessions(userId).catch((error: unknown) => {
        console.error("[auth] revokeSessions on signOut failed:", error);
      });
    },
  },
  secret: process.env.NEXTAUTH_SECRET,
};

/**
 * Invalidate every session issued to `userId` from now on.
 *
 * The one function that writes the cutoff, so "what counts as signed out" has a
 * single definition shared by sign-out and account suspension. Sessions issued
 * after this call are unaffected, which is why a user who signs in again right
 * away is not locked out.
 */
export async function revokeSessions(userId: string, at: Date = new Date()): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: { sessionsValidAfter: at },
  });
}

export interface ReadSessionResult {
  userId: string | null;
  /** True when the session could not be read at all (no secret, no store). */
  unavailable: boolean;
}

/**
 * Read the signed-in user id, failing closed on session-store errors.
 * Next.js control-flow exceptions must propagate to its renderer.
 */

// Logged once per process: per-request logging here would flood on every
// signed-out page view, but total silence is what made the missing-secret
// split-brain (F-004) undiagnosable. Names the variable only, never values.
let missingSecretWarned = false;

export async function readSessionUserId(): Promise<ReadSessionResult> {
  if (!process.env.NEXTAUTH_SECRET) {
    if (!missingSecretWarned) {
      missingSecretWarned = true;
      console.error(
        "[auth] NEXTAUTH_SECRET is not set — returning signed-out for all server session reads. " +
          "Sign-in will still issue cookies, so treat any 'signed in then bounced' loop as this. " +
          "See instrumentation boot validation for the documented contract.",
      );
    }
    return { userId: null, unavailable: true };
  }
  try {
    const session = await getServerSession(authOptions);
    return { userId: session?.user?.id ?? null, unavailable: false };
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      "[auth] session read failed:",
      error instanceof Error ? error.message : String(error),
    );
    return { userId: null, unavailable: true };
  }
}

/** True when Google sign-in is configured and can be offered. */
export function isGoogleEnabled(): boolean {
  return googleEnabled;
}

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      name?: string | null;
      email?: string | null;
      image?: string | null;
      /** Account-wide role. See the `UserRole` enum. */
      role?: string;
    } | null;
  }

  interface User {
    role?: string;
  }
}
