"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BadgeCheck,
  Loader2,
  Sparkles,
  TriangleAlert,
  TrendingUp,
  TrendingDown,
  ThumbsUp,
  ThumbsDown,
  FlaskConical,
  Wallet,
  Target,
  Users,
  Megaphone,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/PageHeader";
import { ErrorNotice } from "@/components/ErrorNotice";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { toErrorDescription, type ErrorDescription } from "@/lib/error-guidance";
import { getOrgId } from "@/lib/org-client";
import { useWorkspacePrefs } from "@/lib/use-workspace-prefs";
import { DEFAULT_CURRENCY_PREF, formatWorkspaceMoney } from "@/lib/workspace-format";

// ─── Types ────────────────────────────────────────────────────────────────

interface PlanPayload {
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

interface StrategyListItem {
  id: string;
  status: "DRAFT" | "APPROVED" | "SUPERSEDED";
  objective: { statement: string } | null;
  approvedAt: string | null;
  createdAt: string;
}

// ─── Small helpers ────────────────────────────────────────────────────────

function fmtMoney(v: number | null, currencyPref: unknown = DEFAULT_CURRENCY_PREF): string {
  // F-005 Phase B: workspace Operating Currency (fail-open USD default).
  if (v === null || !Number.isFinite(v)) return "—";
  return formatWorkspaceMoney(v, currencyPref, { compact: false, digits: v < 100 ? 2 : 0 });
}

function fmtNum(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  return v.toLocaleString("en-US");
}

function fmtPct(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  return (v * 100).toFixed(1) + "%";
}

function epistemicVariant(e: string): "success" | "warning" | "info" {
  if (e === "known") return "success";
  if (e === "predicted") return "info";
  return "warning";
}

function tierVariant(t: string): "destructive" | "warning" | "success" | "outline" {
  if (t === "financial") return "destructive";
  if (t === "publish") return "warning";
  if (t === "draft") return "success";
  return "outline";
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function arr(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

const SUBNAV = [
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

// ─── Page ─────────────────────────────────────────────────────────────────

export default function StrategyPage() {
  const searchParams = useSearchParams();
  // Set by the Content Studio setup card; the back link keeps the first-run
  // flow from stranding the user in a hidden dependency route.
  const fromContent = searchParams.get("from") === "content";
  // F-005 Phase B: money in the workspace Operating Currency (fail-open USD).
  const { currency: workspaceCurrency } = useWorkspacePrefs();
  const [strategies, setStrategies] = useState<StrategyListItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [plan, setPlan] = useState<PlanPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState<ErrorDescription | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [shareTokens, setShareTokens] = useState<Array<{ id: string; scope: string; expiresAt: string | null; maxViews: number | null; viewCount: number; createdAt: string }>>([]);
  const [rejectingId, setRejectingId] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    try {
      const res = await fetch("/api/strategy", { headers: { "x-organization-id": getOrgId() } });
      if (!res.ok) return;
      const body = (await res.json()) as { strategies?: StrategyListItem[] };
      const list = body.strategies ?? [];
      setStrategies(list);
      if (!activeId && list.length > 0) {
        // Prefer APPROVED, else newest.
        const approved = list.find((s) => s.status === "APPROVED");
        setActiveId((approved ?? list[0]).id);
      }
    } catch {
      // best-effort
    }
  }, [activeId]);

  const loadPlan = useCallback(async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/strategy/${id}/plan`, {
        headers: { "x-organization-id": getOrgId() },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}` }));
        setPlan(null);
        return;
      }
      setPlan(await res.json());
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not load the marketing plan." }));
      setPlan(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (activeId) void loadPlan(activeId);
    else setLoading(false);
  }, [activeId, loadPlan]);

  const generate = async () => {
    setGenerating(true);
    setError(null);
    try {
      const res = await fetch("/api/strategy", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify(activeId ? { basedOnPlanId: activeId, regenerateReason: "user_clicked" } : {}),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string; strategyId?: string; cached?: boolean };
      if (!res.ok) {
        setError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Generation failed." }));
        return;
      }
      if (body.strategyId) {
        setActiveId(body.strategyId);
        await loadPlan(body.strategyId);
      }
      await loadList();
    } finally {
      setGenerating(false);
    }
  };

  const approvePlan = async () => {
    if (!activeId) return;
    setApproving(true);
    try {
      const res = await fetch(`/api/strategy/${activeId}/approve`, {
        method: "POST",
        headers: { "x-organization-id": getOrgId() },
      });
      if (!res.ok) return;
      await loadList();
      await loadPlan(activeId);
    } finally {
      setApproving(false);
    }
  };

  const openShare = async () => {
    setShareOpen(true);
    setShareUrl(null);
    try {
      const res = await fetch(`/api/strategy/${activeId}/share`, {
        headers: { "x-organization-id": getOrgId() },
      });
      if (res.ok) {
        const body = (await res.json()) as { tokens?: typeof shareTokens };
        setShareTokens(body.tokens ?? []);
      }
    } catch {
      // best-effort
    }
  };

  const createShareLink = async () => {
    if (!activeId) return;
    try {
      const res = await fetch(`/api/strategy/${activeId}/share`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({ scope: "FULL_PLAN", expiresInDays: 30 }),
      });
      const body = (await res.json().catch(() => ({}))) as { url?: string };
      if (res.ok && body.url) {
        setShareUrl(body.url);
        try {
          await navigator.clipboard.writeText(body.url);
        } catch {
          // clipboard unavailable
        }
        await openShare();
      }
    } catch {
      // best-effort
    }
  };

  const revokeShare = async (tokenId: string) => {
    try {
      await fetch(`/api/share/${tokenId}`, {
        method: "DELETE",
        headers: { "x-organization-id": getOrgId() },
      });
      await openShare();
    } catch {
      // best-effort
    }
  };

  const approveRecommendation = async (id: string) => {
    try {
      const res = await fetch(`/api/recommendations/${id}/approve`, {
        method: "POST",
        headers: { "x-organization-id": getOrgId() },
      });
      const body = (await res.json().catch(() => ({}))) as { state?: string; approvalStage?: string };
      if (!res.ok) return;
      if (body.approvalStage && body.approvalStage !== "APPROVED") {
        // Pending manager review — the card will show ACKNOWLEDGED.
      }
      if (activeId) await loadPlan(activeId);
    } catch {
      // best-effort
    }
  };

  const rejectRecommendation = async (id: string) => {
    const reason = typeof window !== "undefined" ? window.prompt("Why are you rejecting this? (teaches the AI)") : null;
    if (reason === null) return;
    setRejectingId(id);
    try {
      await fetch(`/api/recommendations/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({ status: "DISMISSED", reason: reason || "No reason given" }),
      });
      if (activeId) await loadPlan(activeId);
    } finally {
      setRejectingId(null);
    }
  };

  const topRec = useMemo(() => plan?.recommendations?.[0] ?? null, [plan]);
  const strategy = (plan?.strategy ?? {}) as Record<string, unknown>;
  const objective = (strategy.objective ?? null) as { statement?: string; rationale?: string; timeframe?: string; successCriteria?: string[] } | null;
  const audience = (strategy.audience ?? null) as { primarySegment?: string; rationale?: string; secondarySegments?: string[]; wateringHoles?: string[] } | null;
  const positioning = (strategy.positioning ?? null) as { uvp?: string; expression?: string; differentiators?: string[] } | null;
  const offer = (strategy.offer ?? null) as { coreOffer?: string; leadOffer?: string; urgency?: string } | null;
  const budget = (plan?.budget ?? null) as { totalBudget?: string; allocations?: Array<{ item?: string; share?: string; rationale?: string }>; notes?: string } | null;
  const kpis = useMemo(() => {
    const raw = strategy.kpis;
    return Array.isArray(raw) ? (raw as Array<{ metric?: string; target?: string; why?: string }>) : [];
  }, [strategy]);

  return (
    <div className="flex flex-col gap-6">
      {/* ── Header ── */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
            <span>Marketing</span>
            <span>/</span>
            <span className="font-medium text-foreground">
              {plan ? `Q Plan v${plan.plan.version}` : "Marketing Plan"}
            </span>
          </div>
          <PageHeader
            title="Marketing Plan"
            description="The live strategy document — what's happening, why, what to do next, and what the plan depends on."
          />
          {plan && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Generated {new Date(plan.plan.generatedAt).toLocaleDateString()}
              </span>
              <span>·</span>
              <span>{plan.plan.evidenceCount} evidence sources</span>
              <span>·</span>
              <Badge variant={plan.plan.confidence === "high" ? "success" : plan.plan.confidence === "medium" ? "warning" : "destructive"}>
                {plan.plan.confidence} confidence
              </Badge>
              <Badge variant="outline">{plan.plan.status}</Badge>
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          {fromContent && (
            <Link href="/content" className={buttonVariants({ variant: "ghost", size: "sm" })}>
              ← Content Studio
            </Link>
          )}
          {strategies.length > 1 && (
            <select
              className="rounded-lg border border-border bg-card px-2 py-2 text-sm"
              value={activeId ?? ""}
              onChange={(e) => setActiveId(e.target.value)}
              aria-label="Select plan version"
            >
              {strategies.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.objective?.statement?.slice(0, 40) ?? "Strategy"} · {s.status}
                </option>
              ))}
            </select>
          )}
          <Button variant="outline" onClick={() => void generate()} disabled={generating}>
            {generating ? <Loader2 className="animate-spin" /> : <Sparkles />}
            Regenerate
          </Button>
          <Button variant="outline" onClick={() => void openShare()} disabled={!activeId}>
            ↗ Share
          </Button>
          {plan?.plan.status === "DRAFT" && (
            <Button onClick={() => void approvePlan()} disabled={approving}>
              {approving ? <Loader2 className="animate-spin" /> : <BadgeCheck />}
              Approve Plan
            </Button>
          )}
        </div>
      </div>

      {/* ── Sub-nav ── */}
      <nav className="sticky top-0 z-20 -mx-1 flex gap-1 overflow-x-auto border-b border-border bg-background/95 px-1 py-1 text-sm backdrop-blur">
        {SUBNAV.map(([href, label]) => (
          <a key={href} href={`#${href}`} className="whitespace-nowrap rounded-md px-3 py-2 text-muted-foreground hover:bg-white/5 hover:text-foreground">
            {label}
          </a>
        ))}
      </nav>

      {error && <ErrorNotice error={error} />}

      {loading ? (
        <Card>
          <CardContent className="flex items-center gap-3 p-8 text-sm text-muted-foreground">
            <Loader2 className="animate-spin" /> Loading marketing plan…
          </CardContent>
        </Card>
      ) : !plan ? (
        <Card>
          <CardContent className="flex flex-col gap-3 p-6">
            <p className="text-sm text-muted-foreground">
              No strategy yet. Generate your first marketing plan — it synthesizes your Business Brain,
              positioning, personas, research and history into one document.
            </p>
            <Button onClick={() => void generate()} disabled={generating} className="self-start">
              {generating ? <Loader2 className="animate-spin" /> : <Sparkles />}
              Generate marketing plan
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* ── Overview: AI banner + KPIs + measurement ── */}
          <section id="overview" className="flex flex-col gap-4">
            {topRec ? (
              <Card className="border-primary/30 bg-primary/[0.06]">
                <CardContent className="flex items-start gap-3 p-4">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <div className="flex-1">
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wide text-primary">AI Recommendation</span>
                      <Badge variant={epistemicVariant(topRec.epistemic)}>{topRec.epistemic}</Badge>
                      <Badge variant="outline">{topRec.tier}</Badge>
                    </div>
                    <p className="text-sm leading-relaxed">{topRec.detail || topRec.title}</p>
                    <div className="mt-1 text-xs text-muted-foreground">Source: {topRec.source} · Priority: {topRec.priority}</div>
                  </div>
                  <a href="#recommendations" className="shrink-0">
                    <Button variant="outline" size="sm">Review →</Button>
                  </a>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="p-4 text-sm text-muted-foreground">
                  No open recommendations. Generate recommendations from the Recommendations page to feed this banner.
                </CardContent>
              </Card>
            )}

            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <Card>
                <CardContent className="p-4">
                  <div className="mb-2 text-xs font-medium uppercase text-muted-foreground">Revenue · 30d</div>
                  <div className="text-2xl font-semibold tabular-nums">{fmtMoney(plan.kpis.revenue.value, workspaceCurrency)}</div>
                  <div className="mt-1 text-xs text-muted-foreground">crm.revenue</div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <div className="mb-2 text-xs font-medium uppercase text-muted-foreground">Contribution Profit</div>
                  <div className="text-2xl font-semibold tabular-nums">{fmtMoney(plan.kpis.contributionProfit.value, workspaceCurrency)}</div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {plan.kpis.contributionProfit.value === null ? "Unknown — enter per-product costs to enable" : "revenue − unit costs"}
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-medium uppercase text-muted-foreground">Cost per customer</span>
                    {plan.kpis.cac.value !== null && <TrendingDown className="h-3.5 w-3.5 text-emerald-400" />}
                  </div>
                  <div className="text-2xl font-semibold tabular-nums">{fmtMoney(plan.kpis.cac.value, workspaceCurrency)}</div>
                  <div className="mt-1 text-xs text-muted-foreground">ad spend ÷ new customers</div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-medium uppercase text-muted-foreground">Return per $1</span>
                    {plan.kpis.roas.value !== null && plan.kpis.roas.value >= 1 && <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />}
                  </div>
                  <div className="text-2xl font-semibold tabular-nums">{plan.kpis.roas.value !== null ? `${plan.kpis.roas.value.toFixed(1)}x` : "—"}</div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {plan.kpis.roas.value === null ? "No paid attribution yet — shows —, never a fake number" : "ad revenue ÷ ad spend"}
                  </div>
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardContent className="flex flex-wrap items-center gap-x-6 gap-y-2 p-3 text-xs">
                <span className="font-medium">Measurement plan</span>
                <span className="text-muted-foreground">Primary: <span className="font-medium text-foreground">Contribution Profit</span></span>
                <span className="text-muted-foreground">Guardrails: <span className="font-medium text-foreground">Cost per customer · Return per $1 · Frequency</span></span>
                <span className="text-muted-foreground">Attribution: <span className="font-medium text-foreground">Data-driven (fallback: position-based)</span></span>
                <span className="text-muted-foreground">Review cadence: <span className="font-medium text-foreground">Weekly Mon 9am</span></span>
              </CardContent>
            </Card>

            {objective && (
              <Card>
                <CardContent className="p-4">
                  <p className="text-xs uppercase tracking-wide text-primary">Objective · {str(objective.timeframe, "90 days")}</p>
                  <p className="mt-1 text-sm font-medium leading-relaxed">{str(objective.statement)}</p>
                  {objective.rationale && <p className="mt-1 text-xs text-muted-foreground">{objective.rationale}</p>}
                </CardContent>
              </Card>
            )}
          </section>

          {/* ── Positioning ── */}
          <section id="positioning">
            <Card data-tour="strategy-positioning-known">
              <CardHeader className="flex flex-row items-center justify-between">
                <div className="flex items-center gap-2">
                  <CardTitle className="text-base">Positioning</CardTitle>
                  <Badge variant="success">known</Badge>
                </div>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                {positioning ? (
                  <>
                    <p className="text-sm font-medium leading-relaxed">{str(positioning.uvp)}</p>
                    {positioning.expression && <p className="text-sm text-muted-foreground">{positioning.expression}</p>}
                    {Array.isArray(positioning.differentiators) && positioning.differentiators.length > 0 && (
                      <ul className="space-y-1.5 text-sm">
                        {(positioning.differentiators as string[]).map((d) => (
                          <li key={d} className="flex gap-2"><span className="text-emerald-400">✓</span>{d}</li>
                        ))}
                      </ul>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">No positioning stored on this strategy yet.</p>
                )}
                {audience && (
                  <div className="grid gap-4 border-t border-border pt-4 md:grid-cols-2">
                    <div>
                      <div className="mb-1 flex items-center gap-1 text-xs font-medium uppercase text-muted-foreground"><Users className="h-3 w-3" /> Primary audience</div>
                      <p className="text-sm font-medium">{str(audience.primarySegment)}</p>
                      {audience.rationale && <p className="mt-1 text-xs text-muted-foreground">{audience.rationale}</p>}
                    </div>
                    <div>
                      <div className="mb-1 text-xs font-medium uppercase text-muted-foreground">Where they are</div>
                      <p className="text-xs text-muted-foreground">{arr(audience.wateringHoles).join(", ") || "—"}</p>
                    </div>
                  </div>
                )}
                {offer && (
                  <div className="rounded-lg bg-white/[0.03] p-4">
                    <div className="mb-1 text-xs font-medium uppercase text-muted-foreground">Offer</div>
                    <p className="text-sm"><span className="font-medium">Core:</span> {str(offer.coreOffer)}</p>
                    <p className="text-sm"><span className="font-medium">Lead:</span> {str(offer.leadOffer)}</p>
                    {offer.urgency && <p className="mt-1 text-xs text-muted-foreground">{offer.urgency}</p>}
                  </div>
                )}
              </CardContent>
            </Card>
          </section>

          {/* ── Research ── */}
          <section id="research" className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold">Market Research</h2>
                <Badge variant="warning">inferred</Badge>
              </div>
            </div>
            {plan.research.reports.length === 0 ? (
              <Card><CardContent className="p-4 text-sm text-muted-foreground">No completed research reports yet — run Market Research first for evidence-grounded recommendations.</CardContent></Card>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {plan.research.reports.slice(0, 3).map((r) => (
                  <Card key={r.id}>
                    <CardContent className="p-4">
                      <div className="mb-2 text-xs font-medium uppercase text-muted-foreground">{r.type}</div>
                      <div className="text-sm font-medium">{r.title}</div>
                      {r.summary && <p className="mt-1 line-clamp-3 text-xs text-muted-foreground">{r.summary}</p>}
                      <div className="mt-2 text-xs text-muted-foreground">{new Date(r.generatedAt).toLocaleDateString()}</div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </section>

          {/* ── Funnel ── */}
          <section id="funnel">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <div className="flex items-center gap-2">
                  <CardTitle className="text-sm">Customer Journey / Funnel</CardTitle>
                  <Badge variant="success">known</Badge>
                </div>
                <span className="text-xs text-muted-foreground">Last 30 days · ads + CRM</span>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  {plan.funnel.stages.map((s) => (
                    <div key={s.key} className="flex items-center gap-3">
                      <div className="w-28 shrink-0 text-xs font-medium capitalize text-muted-foreground">{s.label}</div>
                      <div className="flex h-10 flex-1 items-center rounded-lg bg-primary/15 px-4 text-sm font-medium">
                        <span className="tabular-nums">{fmtNum(s.value)}</span>
                        {s.rate !== null && <span className="ml-auto text-xs text-muted-foreground tabular-nums">{fmtPct(s.rate)}</span>}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-3 border-t border-border pt-4 text-xs md:grid-cols-4">
                  <div><div className="mb-1 text-muted-foreground">Cost per customer</div><div className="font-semibold">{fmtMoney(plan.kpis.cac.value, workspaceCurrency)}</div></div>
                  <div><div className="mb-1 text-muted-foreground">Average order</div><div className="font-semibold">{fmtMoney(plan.funnel.economics.aov.value, workspaceCurrency)}</div></div>
                  <div><div className="mb-1 text-muted-foreground">Customer value (12mo)</div><div className="font-semibold">{plan.funnel.economics.ltv.value !== null ? fmtMoney(plan.funnel.economics.ltv.value, workspaceCurrency) : "— (cohort tracking not yet enabled)"}</div></div>
                  <div><div className="mb-1 text-muted-foreground">Open pipeline</div><div className="font-semibold">{plan.funnel.economics.openPipeline.deals} deals · {fmtMoney(plan.funnel.economics.openPipeline.value, workspaceCurrency)}</div></div>
                </div>
                {plan.funnel.leak && plan.funnel.leak.dropoffPct > 0.5 && (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-300">
                    <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span><span className="font-medium">Biggest leak:</span> {(plan.funnel.leak.dropoffPct * 100).toFixed(0)}% drop-off {plan.funnel.leak.from} → {plan.funnel.leak.to}. Fix qualification before scaling spend.</span>
                  </div>
                )}
              </CardContent>
            </Card>
          </section>

          {/* ── Channels ── */}
          <section id="channels" className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold">Channel Strategy</h2>
                <Badge variant="success">known</Badge>
              </div>
            </div>
            {plan.channels.length === 0 ? (
              <Card><CardContent className="p-4 text-sm text-muted-foreground">No channel recommendations on this strategy.</CardContent></Card>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
                {plan.channels.map((c) => (
                  <Card key={str(c.channel)} className="transition-colors hover:border-primary/40">
                    <CardContent className="p-4">
                      <div className="mb-2 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/5"><Megaphone className="h-4 w-4" /></div>
                          <span className="text-sm font-medium">{str(c.channel)}</span>
                        </div>
                        <span className={`text-xs font-bold uppercase ${str(c.rating) === "HIGH" ? "text-emerald-400" : str(c.rating) === "MEDIUM" ? "text-amber-400" : "text-muted-foreground"}`}>{str(c.rating)}</span>
                      </div>
                      <p className="mb-3 text-xs leading-relaxed text-muted-foreground">{str(c.why)}</p>
                      <div className="border-t border-border pt-3 text-xs">
                        <div className="text-muted-foreground">Play</div>
                        <div className="font-medium">{str(c.play)}</div>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </section>

          {/* ── Budget + Content ── */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section id="budget">
              <Card className="h-full">
                <CardHeader className="flex flex-row items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CardTitle className="text-sm">Budget Allocation</CardTitle>
                    <Badge variant="success">known</Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  {budget ? (
                    <>
                      <p className="mb-3 text-sm font-semibold">{str(budget.totalBudget)}</p>
                      <div className="space-y-2 text-sm">
                        {(budget.allocations ?? []).map((a) => (
                          <div key={str(a.item)} className="flex items-center justify-between gap-4">
                            <span className="min-w-0 flex-1 truncate">{str(a.item)} <span className="text-xs text-muted-foreground">— {str(a.rationale)}</span></span>
                            <span className="shrink-0 font-semibold text-primary">{str(a.share)}</span>
                          </div>
                        ))}
                      </div>
                      {budget.notes && <p className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">{budget.notes}</p>}
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">No budget stored on this strategy.</p>
                  )}
                  <div className="mt-3 flex items-start gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
                    <Wallet className="mt-0.5 h-3.5 w-3.5" />
                    <span>Guardrails enforced at approval time: max daily spend · +15% changes need approval · 24h cooling-off.</span>
                  </div>
                </CardContent>
              </Card>
            </section>

            <section id="content">
              <Card className="h-full">
                <CardHeader className="flex flex-row items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CardTitle className="text-sm">Content Pillars</CardTitle>
                    <Badge variant="warning">inferred</Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  {plan.contentPillars.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No content pillars on this strategy.</p>
                  ) : (
                    <div className="space-y-3">
                      {plan.contentPillars.map((p) => (
                        <div key={str(p.pillar)}>
                          <div className="mb-1.5 flex items-center justify-between text-sm">
                            <span className="font-medium">{str(p.pillar)}</span>
                            <span className="text-muted-foreground tabular-nums">{str(p.share)}</span>
                          </div>
                          <p className="mb-1 text-xs text-muted-foreground">{str(p.description)}</p>
                        </div>
                      ))}
                    </div>
                  )}
                  {kpis.length > 0 && (
                    <div className="mt-4 grid grid-cols-1 gap-2 border-t border-border pt-3">
                      {kpis.slice(0, 3).map((k) => (
                        <div key={str(k.metric)} className="flex items-center justify-between gap-3 text-xs">
                          <span className="flex items-center gap-1 text-muted-foreground"><Target className="h-3 w-3" />{str(k.metric)}</span>
                          <span className="font-semibold text-emerald-400">{str(k.target)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </section>
          </div>

          {/* ── Roadmap ── */}
          <section id="roadmap" className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold">30 / 60 / 90 Roadmap</h2>
              <Badge variant="success">known</Badge>
            </div>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {[
                { title: "Days 1–30 · Foundation", items: plan.roadmap.days30, badge: "done" as const },
                { title: "Days 31–60 · Acceleration", items: plan.roadmap.days60, badge: "in progress" as const },
                { title: "Days 61–90 · Scale", items: plan.roadmap.days90, badge: "planned" as const },
              ].map((col) => (
                <Card key={col.title}>
                  <CardHeader className="flex flex-row items-center justify-between py-3">
                    <CardTitle className="text-sm">{col.title}</CardTitle>
                    <Badge variant={col.badge === "done" ? "success" : col.badge === "in progress" ? "default" : "outline"}>{col.badge}</Badge>
                  </CardHeader>
                  <CardContent className="space-y-2 text-sm">
                    {col.items.length === 0 ? (
                      <p className="text-xs text-muted-foreground">Nothing scheduled.</p>
                    ) : (
                      col.items.map((a) => (
                        <div key={a} className="flex gap-2"><span className="text-primary">•</span><span className="text-muted-foreground">{a}</span></div>
                      ))
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          </section>

          {/* ── Recommendations ── */}
          <section id="recommendations" className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold">AI Recommendations</h2>
                <span className="text-xs text-muted-foreground">{plan.recommendations.length} open</span>
              </div>
              <span className="text-xs text-muted-foreground">Approve executes · Reject teaches the system</span>
            </div>
            {plan.recommendations.length === 0 ? (
              <Card><CardContent className="p-4 text-sm text-muted-foreground">No open recommendations. New ones appear here after each analysis run.</CardContent></Card>
            ) : (
              <div className="space-y-3">
                {plan.recommendations.map((r) => (
                  <Card key={r.id}>
                    <CardContent className="flex items-start gap-3 p-4">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><TrendingUp className="h-4 w-4" /></div>
                      <div className="flex-1">
                        <div className="mb-1 flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-medium">{r.title}</h3>
                          <Badge variant={tierVariant(r.tier)}>{r.tier}</Badge>
                          <Badge variant={epistemicVariant(r.epistemic)}>{r.epistemic}</Badge>
                          {r.confidence !== null && (
                            <span
                              title={
                                r.confidenceBreakdown
                                  ? `LLM self-report: ${Math.round((r.confidenceBreakdown.llmRaw ?? 0) * 100)}%\nEvidence completeness: ${Math.round((r.confidenceBreakdown.evidenceCompleteness ?? 0) * 100)}%\nCalibration: ×${(r.confidenceBreakdown.calibrationFactor ?? 1).toFixed(2)}`
                                  : "Blended confidence"
                              }
                            >
                              <Badge variant="outline">🛡 {Math.round(r.confidence * 100)}%</Badge>
                            </span>
                          )}
                          {r.status === "ACKNOWLEDGED" && <Badge variant="default">awaiting review</Badge>}
                        </div>
                        <p className="text-sm leading-relaxed text-muted-foreground">{r.detail}</p>
                        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                          <span>Priority: <span className="font-medium text-foreground">{r.priority}</span></span>
                          <span>Source: {r.source}</span>
                          {r.actionLabel && <span>Action: {r.actionLabel}</span>}
                          {r.tier === "financial" && <span>Requires: <span className="font-medium text-foreground">Owner</span></span>}
                        </div>
                        {r.status === "OPEN" ? (
                          <div className="mt-3 flex items-center gap-2">
                            <Button size="sm" onClick={() => void approveRecommendation(r.id)}><ThumbsUp className="mr-1 h-3 w-3" /> Approve</Button>
                            <Button size="sm" variant="outline" onClick={() => void rejectRecommendation(r.id)} disabled={rejectingId === r.id}><ThumbsDown className="mr-1 h-3 w-3" /> Reject</Button>
                          </div>
                        ) : (
                          <div className="mt-3 text-xs text-muted-foreground">Awaiting review — approval request created, financial tiers need an Owner.</div>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </section>

          {/* ── Experiments ── */}
          <section className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold">Active Experiments</h2>
              <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground"><FlaskConical className="h-3 w-3" />{plan.experiments.length} tracked</span>
            </div>
            {plan.experiments.length === 0 ? (
              <Card><CardContent className="p-4 text-sm text-muted-foreground">No experiments yet. Launch one from the Experiments page.</CardContent></Card>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {plan.experiments.map((e) => (
                  <Card key={e.id}>
                    <CardContent className="flex items-center gap-3 p-3">
                      <div className={`h-2 w-2 shrink-0 rounded-full ${e.status === "RUNNING" ? "animate-pulse bg-primary" : e.status === "COMPLETED" ? "bg-emerald-500" : "bg-muted-foreground"}`} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{e.name}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          {e.metric} · {e.status}
                          {e.confidence !== null ? ` · ${Math.round(e.confidence * 100)}%` : ""}
                          {e.projectedEndAt && e.status === "RUNNING"
                            ? ` · ${Math.max(0, Math.ceil((new Date(e.projectedEndAt).getTime() - Date.now()) / 86400000))}d left`
                            : ""}
                        </div>
                        {typeof e.liftPct === "number" && (
                          <div className={`mt-0.5 text-sm font-semibold tabular-nums ${e.liftPct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                            {e.liftPct >= 0 ? "+" : ""}{e.liftPct}%
                          </div>
                        )}
                        {e.resultSummary && <div className="mt-0.5 truncate text-xs text-emerald-400">{e.resultSummary}</div>}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </section>

          {/* ── Assumptions ── */}
          <section id="assumptions">
            <Card className="border-amber-500/30">
              <CardHeader>
                <div className="flex items-center gap-2">
                  <CardTitle className="text-sm">Assumptions this plan depends on</CardTitle>
                  <span className="ml-auto text-xs text-muted-foreground">
                    {plan.assumptions.filter((a) => a.state === "broken").length > 0
                      ? `${plan.assumptions.filter((a) => a.state === "broken").length} broken — regenerate`
                      : "checked nightly"}
                  </span>
                </div>
                <CardDescription>Validated by the nightly job. Breakage auto-creates a revise-plan recommendation.</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {plan.assumptions.map((a) => (
                  <div
                    key={a.key}
                    className={`rounded-lg border p-3 ${a.state === "broken" ? "border-rose-500/40 bg-rose-500/5" : a.state === "at_risk" ? "border-amber-500/40 bg-amber-500/5" : "border-border bg-white/[0.02]"}`}
                  >
                    <div className="flex items-start gap-2">
                      <span className={`mt-0.5 ${a.state === "broken" ? "text-rose-400" : a.state === "at_risk" ? "text-amber-400" : "text-emerald-400"}`}>
                        {a.state === "broken" ? "🔴" : a.state === "at_risk" ? "⚠️" : a.state === "unknown" ? "○" : "✓"}
                      </span>
                      <div className="flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="text-sm font-medium">{a.label}</div>
                          <Badge variant={a.state === "broken" ? "destructive" : a.state === "at_risk" ? "warning" : a.state === "unknown" ? "outline" : "success"}>
                            {a.state.replace("_", " ")}
                          </Badge>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">{a.detail}</p>
                        {a.lastCheckedAt && (
                          <p className="mt-1 text-[11px] text-muted-foreground">Checked {new Date(a.lastCheckedAt).toLocaleString()}</p>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </section>

          {plan.plan.warnings.length > 0 && (
            <Card className="border-amber-500/30 bg-amber-500/5">
              <CardContent className="flex flex-col gap-2 p-4">
                <span className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-amber-400">
                  <TriangleAlert className="h-3.5 w-3.5" /> Gaps in the evidence
                </span>
                <ul className="list-disc pl-5 text-xs text-amber-200/80">
                  {plan.plan.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {/* ── Version history ── */}
          {strategies.length > 1 && (
            <section>
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Plan history</CardTitle>
                  <CardDescription>Plans are immutable versions — approval supersedes, never overwrites.</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-2">
                  {strategies.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => setActiveId(s.id)}
                      className={`flex items-center justify-between gap-4 rounded-lg border p-3 text-left transition-colors hover:border-primary/40 ${s.id === activeId ? "border-primary/40" : "border-border"}`}
                    >
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="truncate text-sm">{s.objective?.statement ?? "Strategy"}</span>
                        <span className="text-xs text-muted-foreground">
                          {s.approvedAt ? `Approved ${new Date(s.approvedAt).toLocaleString()}` : new Date(s.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <Badge variant={s.status === "APPROVED" ? "success" : s.status === "DRAFT" ? "warning" : "outline"}>{s.status}</Badge>
                    </button>
                  ))}
                </CardContent>
              </Card>
            </section>
          )}

          <footer className="pb-12 pt-4 text-center text-xs text-muted-foreground">
            AI Marketing OS · Marketing Plan · Known facts, inferred conclusions, and predicted forecasts are distinguished throughout.
          </footer>
        </>
      )}

      {/* ── Share modal ── */}
      {shareOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setShareOpen(false)}>
          <div onClick={(e) => e.stopPropagation()}>
            <Card className="w-full max-w-md">
              <CardHeader>
                <CardTitle className="text-base">Share plan</CardTitle>
                <CardDescription>Scoped read-only public link. Raw token is shown once.</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {shareUrl && (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-xs">
                    <div className="mb-1 font-medium text-emerald-300">Link created + copied:</div>
                    <div className="break-all text-muted-foreground">{shareUrl}</div>
                  </div>
                )}
                <Button onClick={() => void createShareLink()}>Create 30-day link</Button>
                {shareTokens.length > 0 && (
                  <div className="flex flex-col gap-2">
                    {shareTokens.map((t) => (
                      <div key={t.id} className="flex items-center justify-between gap-3 rounded-lg border border-border p-2 text-xs">
                        <div>
                          <div className="font-medium">{t.scope}</div>
                          <div className="text-muted-foreground">{t.viewCount}{t.maxViews ? `/${t.maxViews}` : ""} views{t.expiresAt ? ` · expires ${new Date(t.expiresAt).toLocaleDateString()}` : ""}</div>
                        </div>
                        <Button size="sm" variant="outline" onClick={() => void revokeShare(t.id)}>Revoke</Button>
                      </div>
                    ))}
                  </div>
                )}
                <Button variant="outline" onClick={() => setShareOpen(false)}>Close</Button>
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
