"use client";
import { useEffect, useState } from "react";
import { api } from "@/shared/http/api";
interface UsageSummary { tier: string; planName: string; credits: { balance: number; monthlyAllocation: number } }
export function tierLabel(tier: string | null | undefined): string { return tier === "PRO" ? "Starter" : tier === "GROWTH" ? "Growth" : tier === "ENTERPRISE" ? "Enterprise" : "Free"; }
export function useWorkspaceUsage() {
  const [plan, setPlan] = useState<UsageSummary | null>(null), [loading, setLoading] = useState(true);
  useEffect(() => { let cancelled = false; api<UsageSummary>("/settings/usage").then(result => { if (!cancelled) setPlan(result); }).catch(() => { if (!cancelled) setPlan(null); }).finally(() => { if (!cancelled) setLoading(false); }); return () => { cancelled = true; }; }, []);
  return { plan, loading };
}
