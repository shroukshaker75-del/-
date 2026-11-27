"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { AlertCircle, Check, Loader2, UserPlus } from "lucide-react";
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
import { clearActiveOrgId, setActiveOrgId } from "@/features/workspace/hooks/selection";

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
 * Create an account.
 *
 * Registers the account AND its first workspace (which is the first brand), then
 * signs the new user in and sends them to onboarding. One step, because a
 * signup that lands you on a sign-in form is a drop-off point.
 *
 * The client validates shape only; every rule that matters (password strength,
 * uniqueness, plan gating) is re-checked on the server, which is the side that
 * counts. The client check exists to give instant feedback, not to be trusted.
 */
export default function SignupForm({ oauthProviders }: { oauthProviders: EnabledOAuthProvider[] }) {
  const router = useRouter();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [businessName, setBusinessName] = useState("");

  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [oauthPending, setOauthPending] = useState<OAuthProviderId | null>(null);

  const passwordOk = password.length >= 8;
  const canSubmit = name.trim().length > 0 && email.includes("@") && passwordOk && !pending;

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;

    setError(null);
    setPending(true);

    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          password,
          businessName: businessName.trim() || undefined,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        workspaceId?: string;
      };

      if (!res.ok) {
        // Email already registered → almost always a returning user who hit
        // "Create account" instead of "Sign in". Try the password they just
        // typed: if it matches, sign them straight in with no extra step.
        // A wrong password (or a Google-only account with no password yet)
        // falls through to the sign-in link below.
        if (res.status === 409 && data.error === "ACCOUNT_EXISTS") {
          const existing = await signIn("credentials", {
            email: email.trim(),
            password,
            redirect: false,
          });
          if (!existing?.error) {
            clearActiveOrgId();
            router.push("/content");
            router.refresh();
            return;
          }
          setError("You already have an account — sign in instead.");
          setPending(false);
          return;
        }
        setError(data.message ?? "Could not create the account. Try again.");
        setPending(false);
        return;
      }

      // Point the client at the new workspace before signing in, so the
      // dashboard layout resolves it from the cookie instead of falling back
      // to whatever the session's first membership happens to be.
      if (data.workspaceId) setActiveOrgId(data.workspaceId);

      // Now sign in with the same credentials. `redirect: false` so the failure
      // is reported here instead of navigating away.
      const result = await signIn("credentials", {
        email: email.trim(),
        password,
        redirect: false,
      });

      if (result?.error) {
        // The account exists; only the automatic sign-in failed. Send them to
        // the login page rather than showing a generic error.
        router.push("/login?created=1");
        return;
      }

      router.push("/interview");
      router.refresh();
    } catch {
      setError("Something went wrong. Check your connection and try again.");
      setPending(false);
    }
  }

  async function onOAuth(provider: EnabledOAuthProvider) {
    setError(null);
    setOauthPending(provider.id);
    try {
      // New OAuth users land on onboarding, which provisions their first
      // workspace — same as the email signup path above.
      await signIn(provider.id, { callbackUrl: "/interview" });
    } catch {
      // OAuth navigates the whole tab away, so there is normally nothing to
      // await — but a rejected request (offline, proxy error) would otherwise
      // leave the button spinning with no way back.
      setError("We couldn't reach the sign-in service. Check your connection and try again.");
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
          <h1 className="text-xl font-semibold tracking-tight">Create your account</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Free to start. No card, no contract.
          </p>

          {error && (
            <div
              role="alert"
              className="mt-5 flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/[0.08] p-3 text-sm text-destructive"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <p>{error}</p>
            </div>
          )}

          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="name">Your name</Label>
              <Input
                id="name"
                name="name"
                autoComplete="name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Alex Rivera"
              />
            </div>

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
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                aria-describedby="password-hint"
              />
              <p
                id="password-hint"
                className={`flex items-center gap-1.5 text-xs ${
                  password.length === 0
                    ? "text-muted-foreground"
                    : passwordOk
                      ? "text-[var(--success)]"
                      : "text-muted-foreground"
                }`}
              >
                <Check className={`size-3 ${passwordOk ? "opacity-100" : "opacity-30"}`} />
                At least 8 characters. A phrase you can remember beats a scrambled word.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="business">
                Business name <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Input
                id="business"
                name="business"
                autoComplete="organization"
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="Rivera Coffee"
              />
              <p className="text-xs text-muted-foreground">
                You can add more brands later from inside the app.
              </p>
            </div>

            <Button type="submit" className="h-11 w-full" disabled={!canSubmit || oauthPending !== null}>
              {pending ? (
                <>
                  <Loader2 className="animate-spin" />
                  Creating your account…
                </>
              ) : (
                <>
                  <UserPlus />
                  Create account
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
          Already have an account?{" "}
          <Link href="/login" className="font-medium text-primary hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
