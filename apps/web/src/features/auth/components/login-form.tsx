"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn } from "next-auth/react";
import { AlertCircle, Loader2, LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GoogleMark } from "@/components/auth/google-mark";
import {
  AppleMark,
  FacebookMark,
  GitHubMark,
  LinkedInMark,
  MicrosoftMark,
  XMark,
} from "@/components/auth/provider-marks";
import { BrandLogo } from "@/components/BrandLogo";
import type { EnabledOAuthProvider, OAuthProviderId } from "@/server/auth/auth";
import { clearActiveOrgId } from "@/features/workspace/hooks/selection";

/** Brand mark per OAuth provider id. */
function ProviderMark({ id }: { id: OAuthProviderId }) {
  switch (id) {
    case "google":
      return <GoogleMark />;
    case "github":
      return <GitHubMark />;
    case "facebook":
      return <FacebookMark />;
    case "azure-ad":
      return <MicrosoftMark />;
    case "linkedin":
      return <LinkedInMark />;
    case "twitter":
      return <XMark />;
    case "apple":
      return <AppleMark />;
  }
}

/**
 * Sign-in form.
 *
 * Two paths on one page: email + password, or any configured OAuth provider.
 * Providers render only when the server confirmed they are configured —
 * `authOptions` omits a provider without keys, so a button for it would be a
 * guaranteed failure.
 *
 * On success the user lands in the workspace they were last using rather than
 * the "first" one: the sidebar's selection is read back from storage and
 * mirrored into the `amos-active-org` cookie the dashboard layout reads during
 * SSR. Without that, a multi-brand user silently lands in a different business
 * than the one they signed out of.
 */
export default function LoginForm({ oauthProviders }: { oauthProviders: EnabledOAuthProvider[] }) {
  const router = useRouter();
  const params = useSearchParams();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [oauthPending, setOauthPending] = useState<OAuthProviderId | null>(null);

  // NextAuth redirects failed sign-ins back here with `?error=<code>`
  // (pages.error = "/login"). Without surfacing it, a failed OAuth round-trip
  // looks like "nothing happens" — the user lands back on this exact form with
  // no explanation. Map the known codes to one plain sentence each.
  const urlError = params.get("error");
  const urlErrorMessage = urlError ? describeOAuthError(urlError) : null;
  const nextPath = safeCallbackUrl(params.get("callbackUrl"));

  function landWhereTheyLeftOff() {
    // The selected workspace is per-account. Whatever is in localStorage
    // belongs to whoever was signed in *before*, and the client sends it as
    // `x-organization-id` on every tenant request — so a stale id left over
    // from a different account makes the server reject all of them and the
    // dashboard renders empty forever. Drop the selection on sign-in and let
    // `GET /api/account` re-seed it from this user's own memberships.
    clearActiveOrgId();
    router.push(nextPath);
    router.refresh();
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setPending(true);

    try {
      const result = await signIn("credentials", { email, password, redirect: false });

      if (result?.error) {
        // One message for every failure — wrong password, unknown email,
        // suspended account. The server is deliberately non-specific too, and
        // naming a specific reason here would undo that.
        setError("That email and password don't match an account.");
        return;
      }

      landWhereTheyLeftOff();
    } catch {
      // `signIn` reaches for `res.json()` and then `new URL(data.url)`, so any
      // response that isn't the expected JSON — a proxy error page, a dropped
      // connection, a 500 — rejects rather than resolving. Without this catch
      // the rejection escaped the handler, `pending` was never cleared, and the
      // button spun on "Signing in…" forever with nothing on screen to explain
      // it. A failed attempt must always say so.
      setError("We couldn't reach the sign-in service. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  async function onOAuth(provider: EnabledOAuthProvider) {
    setError(null);
    setOauthPending(provider.id);
    // Full redirect: the provider round-trips back to this origin, so there
    // is no same-origin response to await.
    try {
      await signIn(provider.id, { callbackUrl: nextPath });
    } catch {
      // Same failure mode as the credentials form: without this catch a
      // rejected signIn leaves the button stuck on "Opening …" forever.
      setError("We couldn't reach the sign-in service. Check your connection and try again.");
    } finally {
      setOauthPending(null);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-16">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-96 bg-[radial-gradient(60%_50%_at_50%_0%,color-mix(in_srgb,var(--primary)_12%,transparent),transparent)]"
      />

      <div className="w-full max-w-sm">
        <Link href="/" className="mb-8 flex items-center justify-center gap-2 font-semibold">
          <BrandLogo size={32} priority className="size-8" />
          AI Marketing OS
        </Link>

        <div className="rounded-2xl border border-border bg-card p-6 shadow-xl">
          <h1 className="text-xl font-semibold tracking-tight">Welcome back</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Sign in to pick up where you left off.
          </p>

          {(error || urlErrorMessage) && (
            <div
              role="alert"
              className="mt-5 flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/[0.08] p-3 text-sm text-destructive"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <p>{error ?? urlErrorMessage}</p>
            </div>
          )}

          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@yourbusiness.com"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Password</Label>
                <Link
                  href="/forgot-password"
                  className="text-xs font-medium text-primary hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Your password"
              />
            </div>

            <Button type="submit" className="h-11 w-full" disabled={pending || oauthPending !== null}>
              {pending ? (
                <>
                  <Loader2 className="animate-spin" />
                  Signing in…
                </>
              ) : (
                <>
                  <LogIn />
                  Sign in
                </>
              )}
            </Button>
          </form>

          {oauthProviders.length > 0 && (
            <>
              <div className="my-5 flex items-center gap-3">
                <span className="h-px flex-1 bg-border" />
                <span className="text-xs text-muted-foreground">
                  or continue with
                </span>
                <span className="h-px flex-1 bg-border" />
              </div>

              <div className="space-y-2.5">
                {oauthProviders.map((provider) => (
                  <Button
                    key={provider.id}
                    type="button"
                    variant="outline"
                    className="h-11 w-full"
                    onClick={() => onOAuth(provider)}
                    disabled={pending || oauthPending !== null}
                  >
                    {oauthPending === provider.id ? (
                      <>
                        <Loader2 className="animate-spin" />
                        Opening {provider.label}…
                      </>
                    ) : (
                      <>
                        <ProviderMark id={provider.id} />
                        Continue with {provider.label}
                      </>
                    )}
                  </Button>
                ))}
              </div>
            </>
          )}
        </div>

        <p className="mt-6 text-center text-sm text-muted-foreground">
          No account yet?{" "}
          <Link href="/signup" className="font-medium text-primary hover:underline">
            Create one free
          </Link>
        </p>
      </div>
    </main>
  );
}

/**
 * One plain sentence per NextAuth error code, so a bounced OAuth round-trip
 * says what happened instead of silently re-showing the form. Unknown codes
 * fall back to a generic retry message — never a raw dump.
 */
function describeOAuthError(code: string): string {
  switch (code) {
    case "OAuthCallback":
      return "Google couldn't complete the sign-in (its reply was too slow or was rejected). Wait a few seconds and try again.";
    case "Callback":
      return "Google approved you, but saving the session failed (database hiccup). Wait a few seconds and try again.";
    case "OAuthSignin":
      return "Google couldn't start the sign-in. Check your connection and try again.";
    case "OAuthCreateAccount":
      return "Google signed you in, but creating your account failed. Try again — if it persists, use email sign-up instead.";
    case "OAuthAccountNotLinked":
      return "This email is already registered with a different sign-in method. Sign in that way first, then link Google from settings.";
    case "AccessDenied":
      return "Access was denied. If you cancelled the Google prompt, just try again.";
    case "Configuration":
      return "Sign-in is misconfigured on the server. Contact support.";
    case "Verification":
      return "The sign-in link expired or was already used. Try again.";
    default:
      return "Sign-in didn't complete. Try again.";
  }
}

/**
 * Constrain a redirect target to a same-origin absolute path.
 *
 * Rejects anything with a scheme or a host (`//evil.test` is protocol-relative
 * and just as dangerous as `https://evil.test`) by requiring the value to start
 * with a single `/` and not `//`. Falls back to the signed-in home.
 */
export function safeCallbackUrl(raw: string | null): string {
  if (!raw) return "/content";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/content";
  // Backslashes are normalised to `/` by some browsers before navigation.
  if (raw.includes("\\")) return "/content";
  return raw;
}
