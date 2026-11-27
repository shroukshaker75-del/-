"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Check,
  CreditCard,
  ExternalLink,
  Infinity as InfinityIcon,
  Loader2,
  Minus,
  Sparkles,
} from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { api, errorDescriptionOf } from "@/lib/api";
import type { ErrorDescription } from "@/lib/error-guidance";
import { cn } from "@/lib/utils";

// ─── Settings → Plans: upgrade, downgrade, and see what you have left ────────
// Shows three things the sidebar "Upgrade plan" link used to leave unanswered:
// what each tier actually includes, what THIS workspace has consumed, and what
// happens when a limit is hit. The meters are the honest part — a pricing page
// with no usage numbers is just a brochure.

interface UsageItem {
  key: string;
  label: string;
  current: number;
  limit: number;
  limitLabel: string;
  unlimited: boolean;
  allowed: boolean;
  remaining: number;
  ratio: number;
  nearLimit: boolean;
}

interface PlanCard {
  tier: string;
  name: string;
  description: string;
  price: string;
  priceCents: number;
  interval: string;
  highlights: string[];
  limits: Record<string, number>;
  features: Record<string, boolean>;
}

interface CreditState {
  balance: number;
  monthlyAllocation: number;
  usedThisPeriod: number;
  rolloverCredits: number;
  periodStart: string;
  resetsAt: string;
}

interface TopupPack {
  id: string;
  credits: number;
  priceCents: number;
  label: string;
}

interface PlanResponse {
  tier: string;
  planName: string;
  inGoodStanding: boolean;
  status: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  hasBillingAccount: boolean;
  usage: UsageItem[];
  limits: { key: string; label: string }[];
  features: { key: string; label: string }[];
  plans: PlanCard[];
  creemConfigured: boolean;
  credits: CreditState;
  topupPacks: TopupPack[];
}

const TIER_RANK: Record<string, number> = { FREE: 0, PRO: 1, GROWTH: 2, ENTERPRISE: 3 };

export default function PlansPage() {
  const params = useSearchParams();
  const [data, setData] = useState<PlanResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ErrorDescription | null>(null);
  const [pendingTier, setPendingTier] = useState<string | null>(null);
  const [pendingTopup, setPendingTopup] = useState<string | null>(null);

  const checkoutState = params.get("checkout");

  const load = useCallback(async () => {
    try {
      setData(await api<PlanResponse>("/billing/plan"));
      setError(null);
    } catch (err) {
      setError(
        errorDescriptionOf(err) ?? {
          code: "UNKNOWN",
          title: "Could not load your plan",
          message: err instanceof Error ? err.message : "Could not load your plan",
          severity: "error" as const,
        },
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function choose(tier: string) {
    setPendingTier(tier);
    setError(null);
    try {
      const { url } = await api<{ url: string }>("/billing/checkout", {
        method: "POST",
        body: { tier },
      });
      window.location.href = url;
    } catch (err) {
      setError(
        errorDescriptionOf(err) ?? {
          code: "UNKNOWN",
          title: "Could not start checkout",
          message: err instanceof Error ? err.message : "Could not start checkout",
          severity: "error" as const,
        },
      );
      setPendingTier(null);
    }
  }

  async function buyTopup(packId: string) {
    setPendingTopup(packId);
    setError(null);
    try {
      const res = await api<{ granted?: boolean; url?: string }>("/billing/topup", {
        method: "POST",
        body: { packId },
      });
      if (res.url) {
        window.location.href = res.url;
        return;
      }
      // Direct grant (local dev without Creem) — refresh the meters.
      await load();
    } catch (err) {
      setError(
        errorDescriptionOf(err) ?? {
          code: "UNKNOWN",
          title: "Could not start top-up",
          message: err instanceof Error ? err.message : "Could not start top-up",
          severity: "error" as const,
        },
      );
    } finally {
      setPendingTopup(null);
    }
  }

  async function openPortal() {    setPendingTier("portal");
    setError(null);
    try {
      const { url } = await api<{ url: string }>("/billing/portal", { method: "POST" });
      window.location.href = url;
    } catch (err) {
      setError(
        errorDescriptionOf(err) ?? {
          code: "UNKNOWN",
          title: "Could not open the billing portal",
          message: err instanceof Error ? err.message : "Could not open the billing portal",
          severity: "error" as const,
        },
      );
      setPendingTier(null);
    }
  }

  const currentRank = data ? (TIER_RANK[data.tier] ?? 0) : 0;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Plans & billing"
        description="What your workspace can do, what it has used, and how to change tier."
      />

      {checkoutState === "success" && (
        <Banner tone="success">
          Payment received. Your new limits apply as soon as Creem confirms the subscription — usually
          within a few seconds. Refresh if the tier below still looks wrong.
        </Banner>
      )}
      {checkoutState === "cancelled" && (
        <Banner tone="neutral">Checkout cancelled. Nothing was charged.</Banner>
      )}
      {error && (
        <Banner tone="error">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            <strong>{error.title}: </strong>
            {error.message}
            {error.guidance ? ` ${error.guidance}` : ""}
            {error.action ? (
              <>
                {" "}
                <a className="underline underline-offset-2" href={error.action.href}>
                  {error.action.label}
                </a>
              </>
            ) : isNoWorkspaceError(error) ? (
              <>
                {" "}
                <a className="underline underline-offset-2" href="/onboarding">
                  Complete onboarding
                </a>
              </>
            ) : null}
          </span>
        </Banner>
      )}

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading your plan…
        </p>
      ) : !data ? (
        <Banner tone="error">
          {error ? "Could not load billing information." : "Could not load billing information."}
        </Banner>
      ) : (
        <>
          {/* ── Current tier + status ──────────────────────────────────── */}
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold">{data.planName}</h2>
                  <Badge variant={data.inGoodStanding ? "default" : "destructive"}>
                    {data.status ? statusLabel(data.status) : "Active"}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {data.status && !data.inGoodStanding
                    ? "Your last payment failed. Everything still works — update your card to avoid interruption."
                    : data.cancelAtPeriodEnd && data.currentPeriodEnd
                      ? `Cancels ${new Date(data.currentPeriodEnd).toLocaleDateString()}. You keep ${data.planName} until then, then return to Free automatically.`
                      : data.currentPeriodEnd
                        ? `Renews ${new Date(data.currentPeriodEnd).toLocaleDateString()}`
                        : data.tier === "FREE"
                          ? "Free forever — no card, no renewal."
                          : "No renewal scheduled — you return to Free automatically at period end."}
                </p>
              </div>
              {data.hasBillingAccount && (
                <Button variant="outline" onClick={() => void openPortal()} disabled={pendingTier === "portal"}>
                  {pendingTier === "portal" ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <CreditCard className="mr-2 h-4 w-4" />
                  )}
                  Manage billing
                </Button>
              )}
            </CardContent>
          </Card>

          {/* ── AI credits wallet ─────────────────────────────────────── */}
          <Card>
            <CardContent className="flex flex-col gap-3 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold">AI credits</h2>
                  <p className="text-xs text-muted-foreground">
                    {data.credits.usedThisPeriod.toLocaleString()} of{" "}
                    {(data.credits.monthlyAllocation + data.credits.rolloverCredits).toLocaleString()} used
                    {data.credits.rolloverCredits > 0 &&
                      ` (incl. ${data.credits.rolloverCredits.toLocaleString()} rolled over)`}
                    {" · "}resets {new Date(data.credits.resetsAt).toLocaleDateString()}
                  </p>
                </div>
                <span className="text-sm font-semibold tabular-nums">
                  {data.credits.balance.toLocaleString()}{" "}
                  <span className="font-normal text-muted-foreground">left</span>
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                <div
                  className={cn(
                    "h-full rounded-full transition-all",
                    data.credits.balance > 0 ? "bg-primary" : "bg-destructive",
                  )}
                  style={{
                    width: `${Math.min(
                      100,
                      Math.max(
                        4,
                        (data.credits.usedThisPeriod /
                          Math.max(
                            1,
                            data.credits.monthlyAllocation + data.credits.rolloverCredits,
                          )) *
                          100,
                      ),
                    )}%`,
                  }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {data.topupPacks.map((pack) => (
                  <Button
                    key={pack.id}
                    size="sm"
                    variant="secondary"
                    disabled={pendingTopup !== null}
                    onClick={() => void buyTopup(pack.id)}
                  >
                    {pendingTopup === pack.id && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                    {pack.label}
                  </Button>
                ))}
                <span className="text-[11px] text-muted-foreground">
                  Top-ups add credits instantly without changing your plan. Unused credits roll over
                  (max 2× monthly) for one month. Failed generations are refunded automatically.
                </span>
              </div>
            </CardContent>
          </Card>

          {/* ── Usage meters ────────────────────────────────────────────── */}
          <section className="flex flex-col gap-3">
            <div>
              <h2 className="text-sm font-semibold">Your usage</h2>
              <p className="text-xs text-muted-foreground">
                Counted against the {data.planName} plan, for this workspace.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {data.usage.map((u) => (
                <Card key={u.key}>
                  <CardContent className="flex flex-col gap-2 p-4">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-medium text-muted-foreground">{u.label}</span>
                      <span className="text-sm font-semibold tabular-nums">
                        {u.current.toLocaleString()}
                        <span className="text-muted-foreground"> / </span>
                        {u.unlimited ? (
                          <span className="inline-flex items-center gap-1 text-emerald-400">
                            <InfinityIcon className="h-3.5 w-3.5" />
                          </span>
                        ) : (
                          u.limit.toLocaleString()
                        )}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                      <div
                        className={cn(
                          "h-full rounded-full transition-all",
                          u.allowed
                            ? u.nearLimit
                              ? "bg-amber-500"
                              : "bg-primary"
                            : "bg-destructive",
                        )}
                        style={{ width: `${Math.max(u.allowed ? u.ratio * 100 : 100, u.ratio > 0 ? 4 : 0)}%` }}
                      />
                    </div>
                    <p
                      className={cn(
                        "text-[11px]",
                        u.allowed
                          ? u.nearLimit
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-muted-foreground"
                          : "text-destructive",
                      )}
                    >
                      {!u.allowed
                        ? `Limit reached — upgrade to add more`
                        : u.unlimited
                          ? "Unlimited on your plan"
                          : `${u.remaining.toLocaleString()} remaining`}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </section>

          {/* ── Tier cards ──────────────────────────────────────────────── */}
          <section className="flex flex-col gap-3">
            <div>
              <h2 className="text-sm font-semibold">Compare plans</h2>
              <p className="text-xs text-muted-foreground">
                {data.creemConfigured
                  ? "Change tier any time — Creem handles prorating. If your subscription ends, you return to Free automatically."
                  : "Card checkout is not enabled on this deployment; limits still apply."}
              </p>
            </div>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              {data.plans.map((plan) => {
                const isCurrent = plan.tier === data.tier;
                const isUpgrade = (TIER_RANK[plan.tier] ?? 0) > currentRank;
                // Free is never bought — a paid subscription that ends, expires,
                // or is cancelled falls back to Free automatically (webhook +
                // expiry check in getPlanContext). There is deliberately no
                // "Switch to Free" checkout; downgrading is cancelling via the
                // billing portal and letting the fallback do its job.
                const isFreePlan = plan.tier === "FREE";
                if (isFreePlan && !isCurrent) {
                  return (
                    <Card key={plan.tier} className="flex flex-col">
                      <CardContent className="flex flex-1 flex-col gap-4 p-5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h3 className="text-base font-semibold">{plan.name}</h3>
                            <p className="text-xs text-muted-foreground">{plan.description}</p>
                          </div>
                        </div>

                        <p className="text-2xl font-bold tracking-tight">{plan.price}</p>

                        <ul className="flex flex-1 flex-col gap-2 text-sm">
                          {plan.highlights.map((h) => (
                            <li key={h} className="flex items-start gap-2">
                              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                              <span className="text-muted-foreground">{h}</span>
                            </li>
                          ))}
                        </ul>

                        <PlanLimits limits={data.limits} values={plan.limits} />

                        <div className="flex flex-col gap-1.5 border-t border-border pt-3 text-xs">
                          {data.features.map((f) => {
                            const on = plan.features[f.key] === true;
                            return (
                              <div key={f.key} className="flex items-center gap-2">
                                {on ? (
                                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                                ) : (
                                  <Minus className="h-3.5 w-3.5 shrink-0 text-muted-foreground/40" />
                                )}
                                <span className={on ? "" : "text-muted-foreground/50"}>{f.label}</span>
                              </div>
                            );
                          })}
                        </div>

                        <Button className="w-full" variant="outline" disabled>
                          {data.cancelAtPeriodEnd
                            ? "Returning to Free automatically"
                            : "Returns to Free automatically"}
                        </Button>
                        <p className="text-center text-[11px] leading-snug text-muted-foreground">
                          {data.hasBillingAccount ? (
                            <>
                              No need to switch — cancel in{" "}
                              <button
                                type="button"
                                className="underline underline-offset-2 hover:text-foreground"
                                onClick={() => void openPortal()}
                              >
                                Manage billing
                              </button>{" "}
                              and you return to Free
                              {data.currentPeriodEnd
                                ? ` on ${new Date(data.currentPeriodEnd).toLocaleDateString()}`
                                : " at period end"}
                              .
                            </>
                          ) : (
                            "If your subscription ends and you don't renew, you return to Free automatically."
                          )}
                        </p>
                      </CardContent>
                    </Card>
                  );
                }
                return (
                  <Card
                    key={plan.tier}
                    className={cn(
                      "flex flex-col",
                      isCurrent && "border-primary/50 ring-1 ring-primary/20",
                    )}
                  >
                    <CardContent className="flex flex-1 flex-col gap-4 p-5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-base font-semibold">{plan.name}</h3>
                          <p className="text-xs text-muted-foreground">{plan.description}</p>
                        </div>
                        {isCurrent && <Badge>Current</Badge>}
                        {plan.tier === "GROWTH" && !isCurrent && (
                          <Badge variant="secondary">
                            <Sparkles className="mr-1 h-3 w-3" /> Popular
                          </Badge>
                        )}
                      </div>

                      <p className="text-2xl font-bold tracking-tight">{plan.price}</p>

                      <ul className="flex flex-1 flex-col gap-2 text-sm">
                        {plan.highlights.map((h) => (
                          <li key={h} className="flex items-start gap-2">
                            <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                            <span className="text-muted-foreground">{h}</span>
                          </li>
                        ))}
                      </ul>

                      <PlanLimits limits={data.limits} values={plan.limits} />

                      <div className="flex flex-col gap-1.5 border-t border-border pt-3 text-xs">
                        {data.features.map((f) => {
                          const on = plan.features[f.key] === true;
                          return (
                            <div key={f.key} className="flex items-center gap-2">
                              {on ? (
                                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                              ) : (
                                <Minus className="h-3.5 w-3.5 shrink-0 text-muted-foreground/40" />
                              )}
                              <span className={on ? "" : "text-muted-foreground/50"}>{f.label}</span>
                            </div>
                          );
                        })}
                      </div>

                      <Button
                        className="w-full"
                        variant={isUpgrade ? "default" : "outline"}
                        disabled={isCurrent || !data.creemConfigured || pendingTier !== null}
                        onClick={() => void choose(plan.tier)}
                      >
                        {pendingTier === plan.tier ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        ) : null}
                        {isCurrent ? "Your current plan" : isUpgrade ? `Upgrade to ${plan.name}` : `Switch to ${plan.name}`}
                      </Button>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </section>

          {!data.creemConfigured && (
            <Banner tone="neutral">
              <ExternalLink className="h-4 w-4 shrink-0" />
              Card checkout needs <code className="rounded bg-secondary px-1 py-0.5 text-[11px]">CREEM_API_KEY</code>,{" "}
              <code className="rounded bg-secondary px-1 py-0.5 text-[11px]">CREEM_WEBHOOK_SECRET</code> and a product id on each paid
              plan. Everything else on this page works without them.
            </Banner>
          )}
        </>
      )}
    </div>
  );
}

function formatPlanLimit(value: number | undefined): string {
  if (value === undefined) return "—";
  if (value === -1) return "Unlimited";
  return value.toLocaleString();
}

// ─── Per-plan numeric caps (social accounts, workspaces, seats, AI gens) ─────
// The highlights are marketing copy; this is the honest table so a user can
// see "PRO = 100 social accounts" without guessing from a bullet.
function PlanLimits({
  limits,
  values,
}: {
  limits: { key: string; label: string }[];
  values: Record<string, number>;
}) {
  return (
    <div className="flex flex-col gap-1 rounded-lg bg-secondary/40 p-2.5 text-xs">
      {limits.map((l) => {
        const value = values[l.key];
        const unlimited = value === -1;
        const isSocial = l.key === "socialAccounts";
        return (
          <div key={l.key} className="flex items-center justify-between gap-2">
            <span className={isSocial ? "font-semibold" : "text-muted-foreground"}>{l.label}</span>
            <span className="inline-flex items-center gap-1 font-semibold tabular-nums">
              {unlimited ? (
                <>
                  <InfinityIcon className="h-3.5 w-3.5 text-emerald-500" />
                  <span className="text-emerald-600 dark:text-emerald-400">Unlimited</span>
                </>
              ) : (
                formatPlanLimit(value)
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function statusLabel(status: string): string {
  switch (status) {
    case "ACTIVE":
      return "Active";
    case "TRIALING":
      return "Trial";
    case "PAST_DUE":
      return "Past due";
    case "CANCELED":
      return "Cancelled";
    case "INCOMPLETE":
      return "Incomplete";
    case "PAUSED":
      return "Paused";
    default:
      return status;
  }
}

function isNoWorkspaceError(error: ErrorDescription): boolean {
  return ["NO_ORGANIZATION", "ORG_REQUIRED", "ORG_FORBIDDEN", "ORG_NOT_FOUND"].includes(error.code);
}

function Banner({
  tone,
  children,
}: {
  tone: "success" | "error" | "neutral";
  children: React.ReactNode;
}) {
  return (
    <p
      className={cn(
        "flex items-start gap-2 rounded-lg border px-3 py-2 text-sm",
        tone === "success" && "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
        tone === "error" && "border-destructive/30 bg-destructive/10 text-destructive",
        tone === "neutral" && "border-border bg-secondary/40 text-muted-foreground",
      )}
    >
      {children}
    </p>
  );
}
