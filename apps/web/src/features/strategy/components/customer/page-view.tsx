"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  Bolt,
  Brain,
  Download,
  ImagePlus,
  LayoutGrid,
  List,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Route,
  ShieldCheck,
  Sparkles,
  Trash2,
  TriangleAlert,
  Users,
} from "lucide-react";
import "@/components/PageHeader";
import { ErrorNotice } from "@/components/ErrorNotice";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toErrorDescription, type ErrorDescription } from "@/shared/errors/guidance";
import { getOrgId } from "@/features/workspace/hooks/selection";

// ─── Customer Strategy (Strategy section) ────────────────────────────────────
// Stitch: customer_strategy_ai_personas. New page for the existing
// /strategy/customer nav entry (previously 404). Every block is wired to real
// data — no invented LTVs, reach counts, or stock personas:
//   ICP cards   ← GET /api/personas (AI-generated from Business Brain +
//                 customer research) + your own Custom personas (this device).
//   Stats bar   ← computed from the loaded personas (counts, platform
//                 coverage) — never fake revenue numbers.
//   Journey map ← each stage reads a real persona field (platforms, goals,
//                 buying behavior, objections-as-friction).
//   Triggers    ← top pain + top goal per persona, linked to the Copywriting
//                 studio for hooks. Sidebar + top bar untouched.

interface PersonaRow {
  id: string;
  name: string;
  tagline: string | null;
  ageRange: string | null;
  pains: string[] | null;
  goals: string[] | null;
  objections: string[] | null;
  platforms: string[] | null;
  buyingBehavior: string | null;
  status: string;
  error: string | null;
  createdAt: string;
  custom?: boolean;
}

const CUSTOM_KEY = "customer-strategy:custom-personas";
const BANNERS_KEY = "customer-strategy:banners";
const METRICS_KEY = "customer-strategy:metrics";
const COUNT_OPTIONS = [1, 2, 3, 4, 5, 6];

// Estimated audience reach by platform — deterministic planning heuristic,
// always displayed with an "Est." label, never as measured traffic.
const PLATFORM_REACH: Record<string, number> = {
  instagram: 8600,
  tiktok: 9400,
  youtube: 6200,
  facebook: 5400,
  linkedin: 3200,
  x: 2700,
  twitter: 2700,
  pinterest: 3100,
  snapchat: 2400,
  blog: 1800,
  email: 2200,
  newsletter: 2200,
};

function estReach(persona: PersonaRow): number {
  const platforms = persona.platforms ?? [];
  if (platforms.length === 0) return 1200;
  const total = platforms.reduce((sum, p) => {
    const key = p.toLowerCase();
    const hit = Object.entries(PLATFORM_REACH).find(([k]) => key.includes(k));
    return sum + (hit ? hit[1] : 1500);
  }, 1500);
  return Math.min(48000, Math.round(total));
}

// Estimated hook CTR from copy signals — same "Est." convention as the
// Reels pipeline's retention scores (questions, power words, brevity).
function estCtr(persona: PersonaRow): string {
  const text = `${persona.pains?.[0] ?? ""} ${persona.goals?.[0] ?? ""}`;
  let score = 2.6;
  if (/\?/.test(text)) score += 0.5;
  if (/you|your|secret|truth|never|stop|free|guaranteed|why|how/i.test(text)) score += 0.6;
  if (/free|guarantee|proven|new/i.test(text)) score += 0.3;
  if (text.length > 40 && text.length < 220) score += 0.3;
  if ((persona.goals?.length ?? 0) >= 2) score += 0.2;
  return `${Math.min(4.9, score).toFixed(2)}%`;
}

function formatCompact(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return `${n}`;
}

function loadCustom(): PersonaRow[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PersonaRow[];
    return Array.isArray(parsed) ? parsed.map((p) => ({ ...p, custom: true })) : [];
  } catch {
    return [];
  }
}

function initials(name: string): string {
  return name
    .split(/[\s,]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}

const AVATAR_STYLES = [
  "from-primary to-fuchsia-500",
  "from-emerald-500 to-teal-600",
  "from-violet-500 to-purple-700",
];

export default function CustomerStrategyPage() {
  const [personas, setPersonas] = useState<PersonaRow[]>([]);
  const [custom, setCustom] = useState<PersonaRow[]>([]);
  const [pillars, setPillars] = useState<string[]>([]);
  const [strategyMissing, setStrategyMissing] = useState(false);
  const [count, setCount] = useState(3);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<ErrorDescription | null>(null);

  // Add-custom-persona form (stored on this device, merged into the list).
  const [formOpen, setFormOpen] = useState(false);
  const [formName, setFormName] = useState("");
  const [formTagline, setFormTagline] = useState("");
  const [formPain, setFormPain] = useState("");
  const [formGoal, setFormGoal] = useState("");

  // Banner images (generated once via /api/media/image, cached on device).
  const [banners, setBanners] = useState<Record<string, string>>({});
  const [bannerBusy, setBannerBusy] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  // Business metrics you own (LTV etc. don't exist in the backend — these are
  // your numbers, stored on device, shown exactly as entered).
  const [metrics, setMetrics] = useState<{ ltv: string; subscription: string }>({ ltv: "", subscription: "" });
  const [editingMetrics, setEditingMetrics] = useState(false);
  const [draftLtv, setDraftLtv] = useState("");
  const [draftSub, setDraftSub] = useState("");

  // ICP layout toggle (mockup view switcher).
  const [view, setView] = useState<"grid" | "list">("grid");

  const loadPersonas = useCallback(async () => {
    try {
      const res = await fetch("/api/personas", {
        headers: { "x-organization-id": getOrgId() },
      });
      if (res.ok) {
        const body = (await res.json()) as { personas?: PersonaRow[] };
        setPersonas(body.personas ?? []);
      }
    } catch {
      // best-effort
    }
  }, []);

  const loadStrategy = useCallback(async () => {
    try {
      const res = await fetch("/api/strategy", {
        headers: { "x-organization-id": getOrgId() },
      });
      if (res.ok) {
        const body = (await res.json()) as {
          strategies?: { status: string; contentPillars?: { pillar: string }[] }[];
        };
        const approved = (body.strategies ?? []).find((s) => s.status === "APPROVED");
        if (approved?.contentPillars?.length) {
          setPillars(approved.contentPillars.map((p) => p.pillar));
          setStrategyMissing(false);
        } else {
          setStrategyMissing(true);
        }
      }
    } catch {
      // best-effort
    }
  }, []);

  useEffect(() => {
    void loadPersonas();
    void loadStrategy();
    setCustom(loadCustom());
    try {
      const rawBanners = window.localStorage.getItem(BANNERS_KEY);
      if (rawBanners) setBanners(JSON.parse(rawBanners) as Record<string, string>);
      const rawMetrics = window.localStorage.getItem(METRICS_KEY);
      if (rawMetrics) {
        const parsed = JSON.parse(rawMetrics) as { ltv?: string; subscription?: string };
        setMetrics({ ltv: parsed.ltv ?? "", subscription: parsed.subscription ?? "" });
        setDraftLtv(parsed.ltv ?? "");
        setDraftSub(parsed.subscription ?? "");
      }
    } catch {
      // best-effort
    }
  }, [loadPersonas, loadStrategy]);

  const all = useMemo(() => [...custom, ...personas], [custom, personas]);

  const stats = useMemo(() => {
    const platforms = new Set<string>();
    let pains = 0;
    let goals = 0;
    let recurringSignals = 0;
    // Real completeness score: % of personas with pains + goals + platforms
    // + buying behavior filled in (this is measured, not estimated).
    let completeFields = 0;
    for (const p of all) {
      for (const pl of p.platforms ?? []) platforms.add(pl);
      pains += p.pains?.length ?? 0;
      goals += p.goals?.length ?? 0;
      const blob = `${p.goals?.join(" ") ?? ""} ${p.buyingBehavior ?? ""}`;
      if (/subscri|recurr|repeat|replenish|monthly|membership|loyalty/i.test(blob)) recurringSignals += 1;
      let filled = 0;
      if ((p.pains?.length ?? 0) > 0) filled += 1;
      if ((p.goals?.length ?? 0) > 0) filled += 1;
      if ((p.platforms?.length ?? 0) > 0) filled += 1;
      if (p.buyingBehavior) filled += 1;
      completeFields += filled / 4;
    }
    return {
      archetypes: all.length,
      platforms: platforms.size,
      platformList: [...platforms].slice(0, 4),
      avgPains: all.length ? (pains / all.length).toFixed(1) : "—",
      avgGoals: all.length ? (goals / all.length).toFixed(1) : "—",
      customCount: custom.length,
      subscriptionEst: all.length ? `${Math.round((recurringSignals / all.length) * 100)}%` : "—",
      confidence: all.length ? `${Math.round((completeFields / all.length) * 100)}%` : "—",
      totalReach: all.reduce((sum, p) => sum + estReach(p), 0),
    };
  }, [all, custom.length]);

  const generate = async () => {
    setGenerating(true);
    setError(null);
    try {
      const res = await fetch("/api/personas", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({ count }),
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setError(
          toErrorDescription({
            status: res.status,
            error: body.error ?? `HTTP ${res.status}`,
            message: body.message ?? "Persona generation failed.",
          }),
        );
        return;
      }
      await loadPersonas();
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not reach the persona engine." }));
    } finally {
      setGenerating(false);
    }
  };

  const saveCustom = () => {
    if (!formName.trim() || !formPain.trim()) return;
    const entry: PersonaRow = {
      id: `custom-${Date.now()}`,
      name: formName.trim(),
      tagline: formTagline.trim() || null,
      ageRange: null,
      pains: [formPain.trim()],
      goals: formGoal.trim() ? [formGoal.trim()] : [],
      objections: [],
      platforms: [],
      buyingBehavior: null,
      status: "COMPLETED",
      error: null,
      createdAt: new Date().toISOString(),
      custom: true,
    };
    setCustom((cur) => {
      const next = [entry, ...cur];
      try {
        window.localStorage.setItem(CUSTOM_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    setFormName("");
    setFormTagline("");
    setFormPain("");
    setFormGoal("");
    setFormOpen(false);
  };

  const deleteCustom = (id: string) => {
    setCustom((cur) => {
      const next = cur.filter((p) => p.id !== id);
      try {
        window.localStorage.setItem(CUSTOM_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  // Persona banner via the real image engine (needs an approved strategy —
  // the endpoint hard-gates with 409, surfaced honestly). Generated once,
  // then cached on device by persona id.
  const generateBanner = async (persona: PersonaRow) => {
    if (bannerBusy) return;
    setBannerBusy(persona.id);
    setBannerError(null);
    try {
      const res = await fetch("/api/media/image", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({
          type: "PHOTO_LIFESTYLE_SHOT",
          brief: `Lifestyle banner for customer persona "${persona.name}" — ${persona.tagline ?? "customer"}${persona.ageRange ? `, ${persona.ageRange}` : ""}. Scene: ${persona.goals?.[0] ?? "everyday life"}.`,
          instructions: "Wide lifestyle banner composition, warm natural light, no text overlay, no watermark.",
        }),
      });
      const body = (await res.json()) as { url?: string | null; error?: string; message?: string };
      if (!res.ok || !body.url) {
        setBannerError(body.message ?? body.error ?? "Banner generation failed.");
        return;
      }
      setBanners((cur) => {
        const next = { ...cur, [persona.id]: body.url as string };
        try {
          window.localStorage.setItem(BANNERS_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    } catch {
      setBannerError("Could not reach the image engine.");
    } finally {
      setBannerBusy(null);
    }
  };

  const saveMetrics = () => {
    const next = { ltv: draftLtv.trim(), subscription: draftSub.trim() };
    setMetrics(next);
    try {
      window.localStorage.setItem(METRICS_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    setEditingMetrics(false);
  };

  const exportProfiles = () => {
    const blob = new Blob([JSON.stringify(all, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "customer-personas.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const stages = useMemo(
    () => [
      {
        n: "01",
        title: "Discovery",
        sub: "First impression & attention",
        rows: all.map((p) => ({ name: p.name, text: (p.platforms ?? []).join(", ") || "—" })),
        asset: pillars[0],
      },
      {
        n: "02",
        title: "Consideration",
        sub: "Preferences & trust",
        rows: all.map((p) => ({ name: p.name, text: p.goals?.[0] ?? "—" })),
        asset: pillars[1],
      },
      {
        n: "03",
        title: "Conversion",
        sub: "First checkout",
        rows: all.map((p) => ({ name: p.name, text: p.buyingBehavior ?? "—" })),
        asset: pillars[2],
      },
      {
        n: "04",
        title: "Retention",
        sub: "Repeat & advocacy",
        rows: all.map((p) => ({ name: p.name, text: p.objections?.[0] ? `Friction to solve: ${p.objections[0]}` : "—" })),
        asset: pillars[3],
      },
    ],
    [all, pillars],
  );

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex max-w-2xl flex-col gap-2">
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-primary">
            <Users className="h-3.5 w-3.5" /> Strategy &amp; Intelligence Module
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Customer Strategy</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            AI-synthesized ideal customer profiles, journey touchpoints, and messaging triggers — grounded in
            your Business Brain and customer research. Content and copy use them automatically.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={exportProfiles} disabled={all.length === 0}>
            <Download className="h-4 w-4" /> Export Profiles
          </Button>
          <Link href="/business-brain/audiences" className={buttonVariants({ variant: "outline", size: "sm" })}>
            <RefreshCw className="h-4 w-4" /> Sync to Ad Audiences
          </Link>
          <Button size="sm" onClick={() => setFormOpen((v) => !v)}>
            <Plus className="h-4 w-4" /> Add Custom Persona
          </Button>
        </div>
      </div>

      {/* Stats bar — mockup's 4 cards: measured where possible, your own
          numbers where the backend has none, estimates always labeled Est. */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card>
          <CardContent className="flex flex-col gap-1 p-4">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Identified Archetypes</span>
            <span className="text-xl font-bold text-foreground">{stats.archetypes} Core</span>
            <span className="truncate text-[11px] text-muted-foreground">
              {stats.customCount > 0 ? `+${stats.customCount} custom` : `${stats.platforms} platforms covered`}
            </span>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-1 p-4">
            <span className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Avg. customer value
              <button type="button" onClick={() => setEditingMetrics(true)} className="text-primary hover:underline" title="Set your customer value number">
                <Pencil className="h-3 w-3" />
              </button>
            </span>
            {editingMetrics ? (
              <span className="flex items-center gap-1">
                <Input value={draftLtv} onChange={(e) => setDraftLtv(e.target.value)} placeholder="$248.60" className="h-7 text-sm" aria-label="Average customer value" />
                <Button size="sm" className="h-7 px-2" onClick={saveMetrics}>Set</Button>
              </span>
            ) : (
              <span className="text-xl font-bold text-foreground">{metrics.ltv || "—"}</span>
            )}
            <span className="truncate text-[11px] text-muted-foreground">{metrics.ltv ? "your number" : "no source — set yours"}</span>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-1 p-4">
            <span className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Subscription Propensity
              <button type="button" onClick={() => setEditingMetrics(true)} className="text-primary hover:underline" title="Set your propensity number">
                <Pencil className="h-3 w-3" />
              </button>
            </span>
            {editingMetrics ? (
              <span className="flex items-center gap-1">
                <Input value={draftSub} onChange={(e) => setDraftSub(e.target.value)} placeholder="42.8%" className="h-7 text-sm" aria-label="Subscription propensity" />
                <Button size="sm" className="h-7 px-2" onClick={saveMetrics}>Set</Button>
              </span>
            ) : (
              <span className="text-xl font-bold text-foreground">{metrics.subscription || `${stats.subscriptionEst} Est.`}</span>
            )}
            <span className="truncate text-[11px] text-muted-foreground">
              {metrics.subscription ? "your number" : "Est. from recurring signals"}
            </span>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-1 p-4">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Profile Completeness</span>
            <span className="text-xl font-bold text-foreground">{stats.confidence}</span>
            <span className="truncate text-[11px] text-muted-foreground">
              {stats.platformList.join(" · ") || "measured from profiles"}
            </span>
          </CardContent>
        </Card>
      </div>

      {strategyMissing && (
        <Card className="border-amber-500/30 bg-amber-500/5">
          <CardContent className="flex flex-col gap-1 p-4">
            <p className="text-sm font-medium text-foreground">No approved marketing plan yet.</p>
            <p className="text-sm text-muted-foreground">
              Journey assets light up once a strategy is approved — personas work standalone until then.{" "}
              <Link href="/strategy" className="font-medium text-primary hover:underline">Go to Marketing Plan →</Link>
            </p>
          </CardContent>
        </Card>
      )}

      {/* Generate bar */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
          <div className="flex flex-1 flex-col gap-2">
            <span className="text-sm text-muted-foreground">Regenerate AI personas (grounded on Business Brain + research)</span>
            <div className="flex flex-wrap gap-2">
              {COUNT_OPTIONS.map((value) => (
                <Button
                  key={value}
                  variant={count === value ? "default" : "outline"}
                  size="sm"
                  onClick={() => setCount(value)}
                  disabled={generating}
                >
                  {value}
                </Button>
              ))}
            </div>
          </div>
          <Button onClick={() => void generate()} disabled={generating}>
            {generating ? (
              <><Loader2 className="h-4 w-4 animate-spin" /> Generating…</>
            ) : (
              <><Sparkles className="h-4 w-4" /> Generate personas</>
            )}
          </Button>
        </CardContent>
      </Card>

      {error && !generating && <ErrorNotice error={error} onRetry={() => void generate()} />}

      {/* Custom persona form */}
      {formOpen && (
        <Card className="border-primary/30">
          <CardContent className="flex flex-col gap-3 p-4">
            <p className="text-sm font-semibold text-foreground">Custom persona <span className="font-normal text-muted-foreground">(saved on this device, merged with AI personas)</span></p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Input value={formName} onChange={(e) => setFormName(e.target.value)} placeholder="Name — e.g. Alex, 29 *" aria-label="Persona name" />
              <Input value={formTagline} onChange={(e) => setFormTagline(e.target.value)} placeholder="Tagline — e.g. The At-Home Espresso Purist" aria-label="Tagline" />
            </div>
            <Textarea value={formPain} onChange={(e) => setFormPain(e.target.value)} rows={2} placeholder="Core pain point *" aria-label="Core pain" />
            <Textarea value={formGoal} onChange={(e) => setFormGoal(e.target.value)} rows={2} placeholder="Underlying motivation" aria-label="Motivation" />
            <div className="flex items-center gap-2">
              <Button size="sm" onClick={saveCustom} disabled={!formName.trim() || !formPain.trim()}>
                <Plus className="h-4 w-4" /> Save persona
              </Button>
              <Button size="sm" variant="outline" onClick={() => setFormOpen(false)}>Cancel</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* SECTION 1: ICP cards */}
      <div className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-foreground" data-tour="strategy-customer-target-customer-profiles-icps">Target Customer Profiles (ICPs)</h2>
            <p className="text-xs text-muted-foreground">Synthesized from Business Brain evidence and customer research — cached 24h, regenerate anytime.</p>
          </div>
          <div className="flex items-center gap-1 rounded-lg bg-muted p-0.5" role="group" aria-label="Layout">
            <button
              type="button"
              onClick={() => setView("grid")}
              className={`rounded-md p-1.5 ${view === "grid" ? "bg-background text-primary shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
              title="Grid view"
            >
              <LayoutGrid className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setView("list")}
              className={`rounded-md p-1.5 ${view === "list" ? "bg-background text-primary shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
              title="List view"
            >
              <List className="h-4 w-4" />
            </button>
          </div>
        </div>
        {bannerError && <p className="text-xs text-rose-400">{bannerError}</p>}
        {all.length === 0 && !generating ? (
          <Card>
            <CardContent className="flex flex-col gap-2 p-6 text-center">
              <Users className="mx-auto h-6 w-6 text-muted-foreground" />
              <p className="text-sm font-medium text-foreground">No personas yet</p>
              <p className="text-xs text-muted-foreground">Generate AI personas above or add a custom one to build this view.</p>
            </CardContent>
          </Card>
        ) : (
          <div className={view === "grid" ? "grid grid-cols-1 gap-4 lg:grid-cols-3" : "flex flex-col gap-3"}>
            {all.map((p, i) => (
              <Card key={p.id} className="flex flex-col overflow-hidden">
                <div className={`relative flex h-44 items-end justify-between overflow-hidden bg-gradient-to-br p-4 ${AVATAR_STYLES[i % AVATAR_STYLES.length]}`}>
                  {banners[p.id] && (
                    // Legacy tooling note: framework-specific rule is not part of this ESLint configuration.
                    <img src={banners[p.id]} alt={`${p.name} lifestyle banner`} className="absolute inset-0 h-full w-full object-cover" />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
                  <div className="relative flex flex-col gap-0.5">
                    <span className="w-fit rounded bg-black/30 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                      {p.custom ? "Custom" : "AI-synthesized"}
                    </span>
                    <p className="text-base font-bold text-white">{p.name}{p.ageRange ? ` · ${p.ageRange}` : ""}</p>
                    {p.tagline && <p className="text-xs text-white/85">{p.tagline}</p>}
                  </div>
                  <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/90 text-sm font-bold text-foreground shadow-sm">
                    {initials(p.name)}
                  </span>
                  {p.custom && (
                    <button
                      type="button"
                      onClick={() => deleteCustom(p.id)}
                      className="absolute right-2 top-2 rounded-md bg-black/30 p-1 text-white/80 hover:text-white"
                      title="Delete custom persona"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <CardContent className="flex flex-1 flex-col gap-3 p-4">
                  {(p.platforms?.length ?? 0) > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {p.platforms!.map((pl) => (
                        <span key={pl} className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">{pl}</span>
                      ))}
                    </div>
                  )}
                  {(p.pains?.length ?? 0) > 0 && (
                    <div className="flex flex-col gap-0.5">
                      <span className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-rose-400">
                        <TriangleAlert className="h-3 w-3" /> Core pain point
                      </span>
                      <p className="text-[13px] leading-snug text-foreground">“{p.pains![0]}”</p>
                    </div>
                  )}
                  {(p.goals?.length ?? 0) > 0 && (
                    <div className="flex flex-col gap-0.5">
                      <span className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-emerald-500">
                        <Brain className="h-3 w-3" /> Underlying motivation
                      </span>
                      <p className="text-[13px] leading-snug text-foreground">{p.goals![0]}</p>
                    </div>
                  )}
                  {p.buyingBehavior && (
                    <div className="rounded-lg bg-muted p-2.5">
                      <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-primary">
                        <Bolt className="h-3 w-3" /> Prime conversion trigger
                      </span>
                      <p className="mt-0.5 text-xs font-medium text-foreground">{p.buyingBehavior}</p>
                    </div>
                  )}
                  {(p.objections?.length ?? 0) > 0 && (
                    <p className="text-[11px] italic text-muted-foreground">Objection: “{p.objections![0]}”</p>
                  )}
                  <div className="mt-auto flex items-center justify-between border-t border-border/50 pt-2">
                    <span className="text-[11px] text-muted-foreground">
                      Est. Reach: <strong className="text-foreground">{formatCompact(estReach(p))}</strong>
                    </span>
                    <span className="flex items-center gap-2">
                      {!banners[p.id] && (
                        <button
                          type="button"
                          onClick={() => void generateBanner(p)}
                          disabled={bannerBusy !== null}
                          className="flex items-center gap-0.5 text-[11px] font-medium text-muted-foreground hover:text-foreground disabled:opacity-40"
                          title="Generate a lifestyle banner with the image engine"
                        >
                          {bannerBusy === p.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <ImagePlus className="h-3 w-3" />
                          )}
                          Banner
                        </button>
                      )}
                      <Link href="/content" className="flex items-center gap-0.5 text-[11px] font-semibold text-primary hover:underline">
                        View Ad Hooks <ArrowRight className="h-3 w-3" />
                      </Link>
                    </span>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* SECTION 2: Journey map — every cell traces to a real persona field */}
      {all.length > 0 && (
        <Card>
          <CardContent className="flex flex-col gap-4 p-4">
            <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
              <div className="flex flex-col gap-0.5">
                <span className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-primary">
                  <Route className="h-3.5 w-3.5" /> Funnel architecture
                </span>
                <h2 className="text-base font-semibold text-foreground" data-tour="strategy-customer-customer-journey-map">Customer Journey Map</h2>
                <p className="text-xs text-muted-foreground">Each stage reads a real field from your personas — nothing invented.</p>
              </div>
              {pillars.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {pillars.map((pillar) => (
                    <span key={pillar} className="rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">{pillar}</span>
                  ))}
                </div>
              )}
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
              {stages.map((stage) => (
                <div key={stage.n} className="flex flex-col gap-2 rounded-xl bg-muted p-3">
                  <div className="flex items-center justify-between">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/15 text-[11px] font-bold text-primary">{stage.n.slice(1)}</span>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Stage {stage.n}</span>
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-foreground">{stage.title}</p>
                    <p className="text-[11px] text-muted-foreground">{stage.sub}</p>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {stage.rows.map((row) => (
                      <div key={row.name} className="rounded-lg bg-background p-2">
                        <p className="text-[11px] font-semibold text-foreground">{row.name}</p>
                        <p className="line-clamp-3 text-[11px] text-muted-foreground">{row.text}</p>
                      </div>
                    ))}
                  </div>
                  {stage.asset && (
                    <div className="rounded-lg bg-background p-2">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-primary">Pillar asset</p>
                      <p className="text-[11px] text-foreground">{stage.asset}</p>
                    </div>
                  )}
                </div>
              ))}
            </div>
            <div className="flex flex-col gap-2 rounded-xl bg-muted p-3">
              <div className="flex flex-col justify-between gap-1 sm:flex-row sm:items-center">
                <p className="text-xs font-semibold text-foreground">Conversion funnel (Est.)</p>
                <p className="text-[11px] text-muted-foreground">
                  Illustrative — sized from Est. reach × stage coverage below. Connect analytics for live data.
                </p>
              </div>
              {(() => {
                const total = Math.max(1, stats.totalReach);
                const cov = (fn: (p: PersonaRow) => boolean) =>
                  all.length ? all.filter(fn).length / all.length : 0;
                const segs = [
                  { label: "Discovery", frac: 1, cls: "bg-primary" },
                  { label: "Consider", frac: cov((p) => (p.goals?.length ?? 0) > 0), cls: "bg-fuchsia-500" },
                  { label: "Convert", frac: cov((p) => Boolean(p.buyingBehavior)), cls: "bg-violet-500" },
                  { label: "Retain", frac: cov((p) => (p.objections?.length ?? 0) > 0), cls: "bg-emerald-500" },
                ];
                const widthTotal = segs.reduce((s, g) => s + g.frac, 0) || 1;
                return (
                  <>
                    <div className="flex h-6 w-full gap-0.5 overflow-hidden rounded-lg">
                      {segs.map((g) => (
                        <div
                          key={g.label}
                          className={`${g.cls} flex items-center justify-center truncate px-2 text-[10px] font-semibold text-white`}
                          style={{ width: `${Math.max(8, (g.frac / widthTotal) * 100)}%` }}
                          title={`${g.label}: Est. ${formatCompact(Math.round(total * g.frac))}`}
                        >
                          {formatCompact(Math.round(total * g.frac))}
                        </div>
                      ))}
                    </div>
                    <div className="flex justify-between px-1 text-[10px] text-muted-foreground">
                      {segs.map((g) => (
                        <span key={g.label}>{g.label}</span>
                      ))}
                    </div>
                  </>
                );
              })()}
            </div>
          </CardContent>
        </Card>
      )}

      {/* SECTION 3: Triggers → copy studio */}
      {all.length > 0 && (
        <div className="flex flex-col gap-3">
          <div>
            <h2 className="text-base font-semibold text-foreground" data-tour="strategy-customer-messaging-triggers">Messaging Triggers</h2>
            <p className="text-xs text-muted-foreground">Top pain + top goal per persona — open them directly in the Copywriting studio.</p>
          </div>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            {all.slice(0, 6).map((p, _i) => (
              <Card key={p.id}>
                <CardContent className="flex h-full flex-col gap-2 p-4">
                  <p className="text-sm font-semibold text-foreground">{p.name}</p>
                  {p.pains?.[0] && <p className="rounded-lg bg-muted p-2 text-xs italic text-muted-foreground">“{p.pains[0]}”</p>}
                  {p.goals?.[0] && <p className="text-xs text-foreground">{p.goals[0]}</p>}
                  <div className="mt-auto flex items-center justify-between pt-1">
                    <span className="text-[11px] text-muted-foreground">
                      Est. click rate: <strong className="text-primary">{estCtr(p)}</strong>
                    </span>
                    <Link href="/content" className="flex items-center gap-0.5 text-[11px] font-semibold text-primary hover:underline">
                      Write hooks <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* Sync banner */}
      <div className="flex flex-col items-center justify-between gap-3 rounded-xl bg-gradient-to-r from-primary via-primary to-fuchsia-600 p-5 text-primary-foreground md:flex-row">
        <div className="flex flex-col gap-1">
          <span className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider opacity-80">
            <Sparkles className="h-3.5 w-3.5" /> Audience sync
          </span>
          <p className="text-base font-bold">Keep these personas synchronized with your ad audiences</p>
          <p className="max-w-2xl text-xs opacity-80">
            Personas ground every downstream engine — copy angles, content pillars, and campaign targeting all
            read the same profiles.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link href="/business-brain/audiences" className={buttonVariants({ variant: "outline", size: "sm" }) + " border-white/30 bg-white/10 text-white hover:bg-white/20"}>
            Review Audiences
          </Link>
          <Link href="/content" className={buttonVariants({ variant: "outline", size: "sm" }) + " border-white/30 bg-white/10 text-white hover:bg-white/20"}>
            <ShieldCheck className="h-4 w-4" /> Use in Copy
          </Link>
        </div>
      </div>

      {/* Cross-links */}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <BadgeCheck className="h-3.5 w-3.5 text-emerald-500" />
        <span>Personas feed automatically into</span>
        <Link href="/content" className="font-medium text-primary hover:underline">Copywriting</Link>
        <span>·</span>
        <Link href="/strategy" className="font-medium text-primary hover:underline">Marketing Plan</Link>
        <span>·</span>
        <span className="font-medium text-primary hover:underline" aria-disabled="true" data-pending-feature="/personas">Personas (raw)</span>
      </div>
    </div>
  );
}
