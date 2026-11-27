"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertCircle, Check, CheckCircle2, KeyRound, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BrandLogo } from "@/components/BrandLogo";

/**
 * Step 2 of reset: 6-digit code + new password.
 *
 * Error copy is deliberately generic for bad codes (no oracle), specific
 * only for weak passwords and lockouts where the user must act differently.
 */
export default function ResetForm() {
  const params = useSearchParams();
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const passwordOk = newPassword.length >= 8;
  const canSubmit =
    email.includes("@") && /^\d{6}$/.test(code.trim()) && passwordOk && !pending;

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setError(null);
    setPending(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          code: code.trim(),
          newPassword,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        setError(data.message ?? "That code didn't work. Request a new one and try again.");
        return;
      }
      setDone(true);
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
          {done ? (
            <>
              <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
                <CheckCircle2 className="size-5 text-[var(--success)]" />
                Password updated
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                Sign in with your new password. Other devices were signed out.
              </p>
              <Link
                href="/login"
                className="mt-6 flex h-11 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm transition-all hover:brightness-110 active:scale-[0.98]"
              >
                Sign in
              </Link>
            </>
          ) : (
            <>
              <h1 className="text-xl font-semibold tracking-tight">Enter your code</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                The 6-digit code expires 10 minutes after it&apos;s sent.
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

                <div className="space-y-1.5">
                  <Label htmlFor="code">6-digit code</Label>
                  <Input
                    id="code"
                    name="code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    required
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="123456"
                    className="text-center text-lg tracking-[0.5em]"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="newPassword">New password</Label>
                  <Input
                    id="newPassword"
                    name="newPassword"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 8 characters"
                  />
                  <p
                    className={`flex items-center gap-1.5 text-xs ${
                      newPassword.length === 0
                        ? "text-muted-foreground"
                        : passwordOk
                          ? "text-[var(--success)]"
                          : "text-muted-foreground"
                    }`}
                  >
                    <Check className={`size-3 ${passwordOk ? "opacity-100" : "opacity-30"}`} />
                    At least 8 characters.
                  </p>
                </div>

                <Button type="submit" className="h-11 w-full" disabled={!canSubmit}>
                  {pending ? (
                    <>
                      <Loader2 className="animate-spin" />
                      Updating…
                    </>
                  ) : (
                    <>
                      <KeyRound />
                      Set new password
                    </>
                  )}
                </Button>
              </form>

              <p className="mt-4 text-center text-xs text-muted-foreground">
                No code yet?{" "}
                <Link href="/forgot-password" className="font-medium text-primary hover:underline">
                  Send one
                </Link>
              </p>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
