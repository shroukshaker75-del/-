"use client";


import "react";

import "lucide-react";

import "next/link";

import "next/navigation";

import "@/components/PageHeader";

import "@/components/ErrorNotice";

import "@/components/ui/button";

import "@/components/ui/badge";

import "@/components/ui/card";

import "@/shared/errors/guidance";

import "@/features/workspace/hooks/selection";

import "@/features/workspace/hooks/use-preferences";

import { DEFAULT_CURRENCY_PREF, formatWorkspaceMoney } from "@/features/workspace/contracts/format";


// ─── Types ────────────────────────────────────────────────────────────────

export interface PlanPayload {
  plan: {
    id: string;
    status: string;
    version: number;
    generatedAt: string;
    approvedAt: string | null;
    evidenceCount: number;
    confidence: "high" | "medium" | "low";
    warnings: string[];
  };
  kpis: {
    revenue: { value: number | null };
    contributionProfit: { value: number | null; reason?: string };
    cac: { value: number | null };
    roas: { value: number | null };
  };
  funnel: {
    window: string;
    stages: Array<{ key: string; label: string; value: number; rate: number | null; source: string }>;
    economics: {
      aov: { value: number | null };
      ltv: { value: number | null; reason?: string };
      openPipeline: { deals: number; value: number };
    };
    leak: { from: string; to: string; dropoffPct: number } | null;
  };
  strategy: Record<string, unknown>;
  positioning: Record<string, unknown> | null;
  channels: Array<Record<string, unknown>>;
  budget: Record<string, unknown> | null;
  contentPillars: Array<Record<string, unknown>>;
  roadmap: { days30: string[]; days60: string[]; days90: string[]; pillars: string[] };
  recommendations: Array<{
    id: string;
    title: string;
    detail: string;
    priority: string;
    category: string;
    action: string;
    actionLabel: string | null;
    href: string | null;
    source: string;
    status: string;
    tier: string;
    epistemic: string;
    confidence: number | null;
    confidenceBreakdown: { llmRaw?: number; evidenceCompleteness?: number; calibrationFactor?: number } | null;
    createdAt: string;
  }>;
  experiments: Array<{
    id: string;
    name: string;
    status: string;
    metric: string;
    confidence: number | null;
    liftPct: number | null;
    projectedEndAt: string | null;
    winner: string | null;
    resultSummary: string | null;
  }>;
  research: {
    reports: Array<{ id: string; type: string; title: string; summary: string | null; generatedAt: string }>;
    journeys: Array<{ id: string; name: string; description: string | null }>;
  };
  evidence: Array<{ id: string; source: string; excerpt: string | null; scope: string | null; observedAt: string }>;
  assumptions: Array<{
    key: string;
    label: string;
    detail: string;
    state: string;
    currentValue: number | null;
    unit: string | null;
    severity: string;
    lastCheckedAt: string | null;
  }>;
}


export interface StrategyListItem {
  id: string;
  status: "DRAFT" | "APPROVED" | "SUPERSEDED";
  objective: { statement: string } | null;
  approvedAt: string | null;
  createdAt: string;
}


// ─── Small helpers ────────────────────────────────────────────────────────

export function fmtMoney(v: number | null, currencyPref: unknown = DEFAULT_CURRENCY_PREF): string {
  // F-005 Phase B: workspace Operating Currency (fail-open USD default).
  if (v === null || !Number.isFinite(v)) return "—";
  return formatWorkspaceMoney(v, currencyPref, { compact: false, digits: v < 100 ? 2 : 0 });
}


export function fmtNum(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  return v.toLocaleString("en-US");
}


export function fmtPct(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  return (v * 100).toFixed(1) + "%";
}


export function epistemicVariant(e: string): "success" | "warning" | "info" {
  if (e === "known") return "success";
  if (e === "predicted") return "info";
  return "warning";
}


export function tierVariant(t: string): "destructive" | "warning" | "success" | "outline" {
  if (t === "financial") return "destructive";
  if (t === "publish") return "warning";
  if (t === "draft") return "success";
  return "outline";
}


export function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}


export function arr(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}


export const SUBNAV = [
  ["overview", "Overview"],
  ["positioning", "Positioning"],
  ["research", "Research"],
  ["funnel", "Funnel"],
  ["channels", "Channels"],
  ["budget", "Budget"],
  ["content", "Content"],
  ["roadmap", "30/60/90"],
  ["recommendations", "Recommendations"],
  ["assumptions", "Assumptions"],
] as const;
