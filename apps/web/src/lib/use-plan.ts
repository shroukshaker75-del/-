"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";

// ─── Plan tier, readable from anywhere in the UI ─────────────────────────────
// Deliberately tiny and deliberately fail-soft. Components that want to show or
// hide a "Upgrade" affordance should never be the reason a page fails to
// render, so a failed fetch resolves to the Free tier: the most conservative
// assumption, since every gate in `@/lib/billing` also defaults to Free.

export interface PlanSummary {
  tier: string;
  planName: string;
  inGoodStanding: boolean;
  status?: string | null;
  trialEndsAt?: string | null;
  usage: Array<{ key: string; allowed: boolean; nearLimit: boolean; label: string }>;
}

const TIER_RANK: Record<string, number> = { FREE: 0, PRO: 1, GROWTH: 2, ENTERPRISE: 3 };

export function isPaidTier(tier: string | undefined | null): boolean {
  return (TIER_RANK[tier ?? "FREE"] ?? 0) > 0;
}

export function tierLabel(tier: string | undefined | null): string {
  switch (tier) {
    case "PRO":
      return "Starter";
    case "GROWTH":
      return "Growth";
    case "ENTERPRISE":
      return "Enterprise";
    default:
      return "Free";
  }
}

export function isTrialing(plan: PlanSummary | null | undefined): boolean {
  if (!plan) return false;
  if (plan.status === "TRIALING") return true;
  if (plan.trialEndsAt) {
    const end = new Date(plan.trialEndsAt).getTime();
    if (Number.isFinite(end) && end > Date.now()) return true;
  }
  return false;
}

export function usePlan(): { plan: PlanSummary | null; loading: boolean } {
  const [plan, setPlan] = useState<PlanSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    api<PlanSummary>("/billing/plan")
      .then((data) => {
        if (!cancelled) setPlan(data);
      })
      .catch(() => {
        if (!cancelled) setPlan(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { plan, loading };
}
