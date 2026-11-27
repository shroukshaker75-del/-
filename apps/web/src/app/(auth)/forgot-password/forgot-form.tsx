"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Loader2, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BrandLogo } from "@/components/BrandLogo";

/**
 * Step 1 of reset: ask for the account email, send a 6-digit code.
 *
 * The API always answers `{ ok: true }` (no account oracle), so this page
 * shows the same "check your inbox" state for unknown emails too. The link
 * to the code-entry page carries the email along for convenience only.
 */
export default function ForgotForm() {
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!email.includes("@") || pending) return;
    setError(null);
    setPending(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      if (!res.ok && res.status !== 200) {
        setError("We couldn't send the code. Check your connection and try again.");
        return;
      }
      setSent(true);
    } catch {
      setError("We couldn't reach the service. Check your connection and try again.");
    } finally {
      setPending(false);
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
          {sent ? (
            <>
              <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
                <CheckCircle2 className="size-5 text-[var(--success)]" />
                Check your inbox
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                If an account uses <span className="font-medium text-foreground">{email.trim()}</span>,
                a 6-digit code is on its way. It expires in 10 minutes.
              </p>
              <Link
                href={`/reset-password?email=${encodeURIComponent(email.trim())}`}
                className="mt-6 flex h-11 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm transition-all hover:brightness-110 active:scale-[0.98]"
              >
                Enter the code
              </Link>
              <button
                type="button"
                onClick={() => setSent(false)}
                className="mt-3 w-full text-center text-xs text-muted-foreground hover:text-foreground"
              >
                Wrong email? Try again
              </button>
            </>
          ) : (
            <>
              <h1 className="text-xl font-semibold tracking-tight">Reset your password</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                We&apos;ll email you a 6-digit code to get back in.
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

                <Button type="submit" className="h-11 w-full" disabled={pending || !email.includes("@")}>
                  {pending ? (
                    <>
                      <Loader2 className="animate-spin" />
                      Sending code…
                    </>
                  ) : (
                    <>
                      <Mail />
                      Send reset code
                    </>
                  )}
                </Button>
              </form>
            </>
          )}
        </div>

        <p className="mt-6 text-center text-sm text-muted-foreground">
          Remembered it?{" "}
          <Link href="/login" className="font-medium text-primary hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
