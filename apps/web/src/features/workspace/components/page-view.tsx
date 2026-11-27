"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bell,
  Building2,
  Globe,
  Lock,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccounts } from "@/features/workspace/hooks/use-accounts";
import { getOrgId } from "@/features/workspace/hooks/selection";
import { tierLabel, useWorkspaceUsage } from "@/features/workspace/hooks/use-usage";

// ─── Settings → General: system & workspace governance ───────────────────────
// Design: general_settings_workspace_system_governance
// Org profile, alert dispatch, brand voice defaults, security, localization, danger zone.

const DEFAULTS = {
  orgName: "",
  slug: "",
  timezone: "(GMT-08:00) Pacific Time (US & Canada)",
  currency: "USD ($) United States Dollar",
  fiscal: "January (Calendar Year)",
  persona: "Artisanal Authority & Specialty Sensory (Origin-focused, refined, direct-trade)",
  units: "Metric & Imperial Dual Mode (kg / 12oz)",
  supportEmail: "",
  brandMarkUrl: "",
  faviconUrl: "",
  language: "English (US)",
  dateFmt: "YYYY-MM-DD (ISO 8601)",
  numberFmt: "1,234,567.89 (Standard)",
  alerts: { briefing: true, churn: true, spike: true, sms: false },
  integrity: true,
};

interface SettingsStats {
  products: number;
  mediaAssets: number;
  campaigns: number;
  socialAccounts: number;
}

function Toggle({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button
      onClick={onClick}
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${on ? "bg-indigo-600" : "bg-muted"}`}
    >
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? "left-[22px]" : "left-0.5"}`} />
    </button>
  );
}

/** Appends ?org= for headerless <img> loads of workspace brand assets. */
function withOrgParam(url: string, orgId: string | null): string {
  if (!url || !orgId) return url;
  return `${url}${url.includes("?") ? "&" : "?"}org=${encodeURIComponent(orgId)}`;
}

function AssetUploader({
  title,
  hint,
  url,
  uploading,
  accept,
  onPick,
}: {
  title: string;
  hint: string;
  url: string;
  uploading: boolean;
  accept: string;
  onPick: (file: File) => void;
}) {
  return (
    <div className="flex items-center gap-2.5 rounded-lg border bg-background p-2.5 text-xs">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-indigo-500/10 text-sm font-bold text-indigo-500">
        {url ? (
          // Legacy tooling note: framework-specific rule is not part of this ESLint configuration.
          <img src={url} alt={title} className="h-full w-full object-contain" />
        ) : (
          "🖼"
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{title}</p>
        <p className="text-muted-foreground">{hint}</p>
        <p className="mt-0.5 font-medium text-emerald-600 dark:text-emerald-400">
          {uploading ? "Uploading…" : url ? "Uploaded ✓" : "No file yet"}
        </p>
      </div>
      <label className="flex shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 py-1.5 font-medium text-indigo-500 hover:bg-indigo-500/10">
        <Upload className="h-3.5 w-3.5" />
        {uploading ? "…" : "Upload"}
        <input
          type="file"
          accept={accept}
          className="hidden"
          disabled={uploading}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) onPick(file);
          }}
        />
      </label>
    </div>
  );
}

function CheckRow({
  title,
  desc,
  checked,
  onChange,
}: {
  title: string;
  desc: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5">
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="mt-1 h-4 w-4 shrink-0 accent-indigo-600"
      />
      <span>
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{desc}</span>
      </span>
    </label>
  );
}

export default function SettingsPage() {
  const { user, current, loading: accountsLoading } = useAccounts();
  const { plan } = useWorkspaceUsage();
  const router = useRouter();

  // Signed-out visitors do not belong here. /home does this server-side
  // (redirect to /login?callbackUrl=/home); this page is a client component
  // so it performs the same redirect once the account state resolves.
  useEffect(() => {
    if (!accountsLoading && !user) {
      router.replace("/login?callbackUrl=/settings");
    }
  }, [accountsLoading, user, router]);

  const [orgName, setOrgName] = useState(DEFAULTS.orgName);
  const [slug, setSlug] = useState(DEFAULTS.slug);
  const [timezone, setTimezone] = useState(DEFAULTS.timezone);
  const [currency, setCurrency] = useState(DEFAULTS.currency);
  const [fiscal, setFiscal] = useState(DEFAULTS.fiscal);
  const [persona, setPersona] = useState(DEFAULTS.persona);
  const [units, setUnits] = useState(DEFAULTS.units);
  const [supportEmail, setSupportEmail] = useState(DEFAULTS.supportEmail);
  const [brandMarkUrl, setBrandMarkUrl] = useState(DEFAULTS.brandMarkUrl);
  const [faviconUrl, setFaviconUrl] = useState(DEFAULTS.faviconUrl);
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null);
  const [language] = useState(DEFAULTS.language);
  const [dateFmt, setDateFmt] = useState(DEFAULTS.dateFmt);
  const [numberFmt, setNumberFmt] = useState(DEFAULTS.numberFmt);

  const [alerts, setAlerts] = useState(DEFAULTS.alerts);
  const [integrity, setIntegrity] = useState(DEFAULTS.integrity);
  const [saved, setSaved] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteSlug, setDeleteSlug] = useState("");

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [orgId, setOrgId] = useState<string | null>(null);
  const [stats, setStats] = useState<SettingsStats | null>(null);
  const [checkResults, setCheckResults] = useState<{ check: string; status: string; detail: string }[] | null>(null);
  const [runningChecks, setRunningChecks] = useState(false);

  // Load persisted workspace settings once.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/settings", {
          headers: { "x-organization-id": getOrgId() },
        });
        const body = (await res.json()) as {
          organization?: { id: string; name: string; slug: string };
          preferences?: Record<string, unknown>;
          stats?: SettingsStats;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok) {
          setLoadError(body.error ?? "Could not load settings.");
          return;
        }
        setOrgId(body.organization?.id ?? null);
        if (body.organization) {
          setOrgName(body.organization.name ?? "");
          setSlug(body.organization.slug ?? "");
        }
        const prefs = body.preferences ?? {};
        const str = (v: unknown, fallback: string) =>
          typeof v === "string" && v ? v : fallback;
        // Only English (US) is supported — any stored non-US language from
        // before the locale cull is ignored and overwritten on next save.
        setTimezone(str(prefs.timezone, DEFAULTS.timezone));
        setCurrency(str(prefs.currency, DEFAULTS.currency));
        setFiscal(str(prefs.fiscal, DEFAULTS.fiscal));
        setPersona(str(prefs.persona, DEFAULTS.persona));
        setUnits(str(prefs.units, DEFAULTS.units));
        setSupportEmail(str(prefs.supportEmail, DEFAULTS.supportEmail));
        setBrandMarkUrl(str(prefs.brandMarkUrl, DEFAULTS.brandMarkUrl));
        setFaviconUrl(str(prefs.faviconUrl, DEFAULTS.faviconUrl));
        setDateFmt(str(prefs.dateFmt, DEFAULTS.dateFmt));
        setNumberFmt(str(prefs.numberFmt, DEFAULTS.numberFmt));
        const savedAlerts = (prefs.alerts ?? {}) as Record<string, unknown>;
        setAlerts({
          briefing: savedAlerts.briefing ?? DEFAULTS.alerts.briefing,
          churn: savedAlerts.churn ?? DEFAULTS.alerts.churn,
          spike: savedAlerts.spike ?? DEFAULTS.alerts.spike,
          sms: savedAlerts.sms ?? DEFAULTS.alerts.sms,
        } as typeof DEFAULTS.alerts);
        if (typeof prefs.integrity === "boolean") setIntegrity(prefs.integrity);
        if (body.stats) setStats(body.stats);
      } catch {
        if (!cancelled) setLoadError("Could not reach the settings service.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const workspaceName = current?.businessName ?? current?.name ?? orgName;

  const collectPreferences = () => ({
    timezone,
    currency,
    fiscal,
    persona,
    units,
    supportEmail,
    brandMarkUrl,
    faviconUrl,
    language,
    dateFmt,
    numberFmt,
    alerts,
    integrity,
  });

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({ name: orgName.trim(), slug: slug.trim(), preferences: collectPreferences() }),
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setSaveError(body.message ?? body.error ?? "Save failed.");
        return;
      }
      setSaved(true);
      setNotice(null);
      window.setTimeout(() => setSaved(false), 2500);
    } catch {
      setSaveError("Could not reach the settings service.");
    } finally {
      setSaving(false);
    }
  };

  const reset = () => {
    setOrgName(workspaceName || DEFAULTS.orgName);
    setTimezone(DEFAULTS.timezone);
    setCurrency(DEFAULTS.currency);
    setFiscal(DEFAULTS.fiscal);
    setPersona(DEFAULTS.persona);
    setUnits(DEFAULTS.units);
    setSupportEmail(DEFAULTS.supportEmail);
    setBrandMarkUrl(DEFAULTS.brandMarkUrl);
    setFaviconUrl(DEFAULTS.faviconUrl);
    setDateFmt(DEFAULTS.dateFmt);
    setNumberFmt(DEFAULTS.numberFmt);
    setAlerts(DEFAULTS.alerts);
    setIntegrity(DEFAULTS.integrity);
    setNotice("Defaults restored locally — press Save Changes to persist.");
  };

  const sendTestPing = async () => {
    setSaveError(null);
    try {
      const res = await fetch("/api/settings/test-ping", {
        method: "POST",
        headers: { "x-organization-id": getOrgId() },
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) {
        setSaveError(body.error ?? "Test ping failed.");
        return;
      }
      setNotice("Test ping sent — see it on the Alerts page.");
    } catch {
      setSaveError("Could not reach the settings service.");
    }
  };

  const uploadAsset = async (slot: "brandMark" | "favicon", file: File) => {
    setUploadingSlot(slot);
    setSaveError(null);
    try {
      const form = new FormData();
      form.append("slot", slot);
      form.append("file", file);
      const res = await fetch("/api/settings/brand-assets", {
        method: "POST",
        headers: { "x-organization-id": getOrgId() },
        body: form,
      });
      const body = (await res.json()) as { url?: string; error?: string; message?: string };
      if (!res.ok) {
        setSaveError(body.message ?? body.error ?? "Upload failed.");
        return;
      }
      // The upload endpoint persists the URL into preferences immediately —
      // no Save press needed.
      if (slot === "brandMark") setBrandMarkUrl(body.url ?? "");
      else setFaviconUrl(body.url ?? "");
      setNotice(`${slot === "brandMark" ? "Brand mark" : "Favicon"} uploaded.`);
    } catch {
      setSaveError("Could not reach the settings service.");
    } finally {
      setUploadingSlot(null);
    }
  };

  const runChecks = async () => {
    setRunningChecks(true);
    setSaveError(null);
    try {
      const res = await fetch("/api/settings/alert-checks", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({}),
      });
      const body = (await res.json()) as {
        results?: { check: string; status: string; detail: string }[];
        error?: string;
      };
      if (!res.ok) {
        setSaveError(body.error ?? "Checks failed.");
        return;
      }
      setCheckResults(body.results ?? []);
    } catch {
      setSaveError("Could not reach the settings service.");
    } finally {
      setRunningChecks(false);
    }
  };

  const deleteWorkspace = async () => {
    setSaveError(null);
    try {
      const res = await fetch("/api/settings/workspace", {
        method: "DELETE",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({ confirm: deleteSlug.trim() }),
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setSaveError(body.message ?? body.error ?? "Delete failed.");
        return;
      }
      window.location.href = "/onboarding";
    } catch {
      setSaveError("Could not reach the settings service.");
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="System & Workspace Governance"
        description="Workspace identity, alert routing, brand operating defaults, security posture, and lifecycle controls."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={reset} disabled={loading || !user}>
              <RotateCcw className="mr-1 h-4 w-4" /> Reset Defaults
            </Button>
            <Button size="sm" onClick={() => void save()} disabled={loading || saving || !user}>
              <Save className="mr-1 h-4 w-4" /> {saving ? "Saving…" : saved ? "Saved ✓" : "Save Changes"}
            </Button>
          </>
        }
      />
      {loadError && <p className="text-xs text-rose-400">{loadError}</p>}
      {saveError && <p className="text-xs text-rose-400">{saveError}</p>}
      {notice && <p className="text-xs text-emerald-500">{notice}</p>}
      <p className="text-xs text-muted-foreground">
        Dashboard › Settings Suite › General Settings ·{" "}
        <Badge variant="secondary" className="ml-1 text-[10px]">● Stored in workspace DB</Badge>
      </p>

      {/* Instance header */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-4 pt-6">
          <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-amber-700/15 text-2xl">☕</div>
          <div className="min-w-[220px] flex-1">
            <p className="flex flex-wrap items-center gap-2 text-lg font-bold">
              {loading ? "Loading…" : workspaceName || "Workspace"}{" "}
              <Badge variant="secondary" className="text-[10px]">
                {plan ? `${tierLabel(plan.tier)} plan` : "…"}
              </Badge>
            </p>
            <p className="text-xs text-muted-foreground">
              Instance UID: <span className="font-mono text-indigo-500">{orgId ? `${orgId.slice(0, 13)}…` : "—"}</span>
            </p>
            {user?.email && <p className="text-[11px] text-muted-foreground">Signed in as {user.email}</p>}
          </div>
          <div className="flex gap-6 text-center">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Products</p>
              <p className="text-lg font-bold text-emerald-500">{stats ? stats.products : "—"}</p>
            </div>
            <div className="border-l pl-6">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Media<br />Assets</p>
              <p className="text-lg font-bold">{stats ? stats.mediaAssets : "—"}</p>
            </div>
            <div className="border-l pl-6">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Campaigns /<br />Accounts</p>
              <p className="text-lg font-bold text-violet-500">
                {stats ? `${stats.campaigns} / ${stats.socialAccounts}` : "—"}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="flex flex-col gap-6">
          {/* Organization profile */}
          <Card>
            <CardContent className="grid gap-4 pt-6">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-2 font-semibold" data-tour="settings-organization-profile">
                  <Building2 className="h-4 w-4 text-indigo-500" /> Organization Profile
                </h3>
                <span className="text-[11px] text-muted-foreground">Tenant Registry: Active</span>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label>Organization Legal Name</Label>
                  <Input value={orgName} onChange={(e) => setOrgName(e.target.value)} />
                  <p className="text-[11px] text-muted-foreground">Displayed on external multi-channel collateral & receipts.</p>
                </div>
                <div className="grid gap-1.5">
                  <Label>Workspace Slug</Label>
                  <div className="flex items-center overflow-hidden rounded-md border border-input">
                    <span className="whitespace-nowrap bg-muted/60 px-2 py-2 font-mono text-xs text-muted-foreground">app.growthpulse.ai/w/</span>
                    <input value={slug} onChange={(e) => setSlug(e.target.value)} className="h-9 w-full bg-transparent px-2 font-mono text-sm outline-none" />
                  </div>
                  <p className="text-[11px] text-muted-foreground">Permanent routing identifier for webhooks.</p>
                </div>
              </div>
              <div className="rounded-lg bg-indigo-500/[0.05] p-3">
                <p className="mb-2 text-sm font-medium">Visual Identity & Assets</p>
                <p className="mb-2 text-[11px] text-muted-foreground">
                  Stored on this workspace and available to posting flows (social, video, campaign ads).
                </p>
                <div className="grid gap-3 md:grid-cols-2">
                  <AssetUploader
                    title="Brand mark"
                    hint="PNG / JPEG / WebP • Max 5MB"
                    url={brandMarkUrl ? withOrgParam(brandMarkUrl, orgId) : ""}
                    uploading={uploadingSlot === "brandMark"}
                    accept="image/png,image/jpeg,image/webp"
                    onPick={(file) => void uploadAsset("brandMark", file)}
                  />
                  <AssetUploader
                    title="Favicon"
                    hint="PNG or ICO, ideally 32×32"
                    url={faviconUrl ? withOrgParam(faviconUrl, orgId) : ""}
                    uploading={uploadingSlot === "favicon"}
                    accept="image/png,image/jpeg,image/webp,image/x-icon"
                    onPick={(file) => void uploadAsset("favicon", file)}
                  />
                </div>
              </div>
              <div className="grid gap-3 md:grid-cols-3">
                <div className="grid min-w-0 gap-1.5">
                  <Label>Timezone Base</Label>
                  <select value={timezone} title={timezone} onChange={(e) => setTimezone(e.target.value)} className="h-9 w-full min-w-0 max-w-full truncate overflow-hidden text-ellipsis rounded-md border border-input bg-transparent px-2 text-sm">
                    <option>(GMT-08:00) Pacific Time (US & Canada)</option>
                    <option>(GMT-05:00) Eastern Time (US & Canada)</option>
                    <option>(GMT+00:00) UTC Universal</option>
                  </select>
                </div>
                <div className="grid min-w-0 gap-1.5">
                  <Label>Operating Currency</Label>
                  <select value={currency} title={currency} onChange={(e) => setCurrency(e.target.value)} className="h-9 w-full min-w-0 max-w-full truncate overflow-hidden text-ellipsis rounded-md border border-input bg-transparent px-2 text-sm">
                    <option>USD ($) United States Dollar</option>
                    <option>EUR (€) Eurozone</option>
                    <option>CAD ($) Canadian Dollar</option>
                  </select>
                </div>
                <div className="grid min-w-0 gap-1.5">
                  <Label>Fiscal Cycle Start</Label>
                  <select value={fiscal} title={fiscal} onChange={(e) => setFiscal(e.target.value)} className="h-9 w-full min-w-0 max-w-full truncate overflow-hidden text-ellipsis rounded-md border border-input bg-transparent px-2 text-sm">
                    <option>January (Calendar Year)</option>
                    <option>April (UK/Q2 Standard)</option>
                    <option>October (Federal Fiscal)</option>
                  </select>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Brand voice */}
          <Card>
            <CardContent className="grid gap-4 pt-6">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold" data-tour="settings-brand-voice-operating-defaults">◍ Brand Voice & Operating Defaults</h3>
                <Badge variant="secondary" className="bg-violet-500/10 text-[10px] text-violet-500">Autonomous Roastery Logic</Badge>
              </div>
              <div className="grid gap-1.5">
                <Label>Default Roastery Persona</Label>
                <select value={persona} onChange={(e) => setPersona(e.target.value)} className="h-9 rounded-md border border-input bg-transparent px-2 text-sm">
                  <option>Artisanal Authority & Specialty Sensory (Origin-focused, refined, direct-trade)</option>
                  <option>Warm Neighborhood Cafe (Approachable, friendly, morning-ritual centered)</option>
                  <option>High-Energy Direct-to-Consumer (Bold roast profiles, caffeine perks, fast conversion)</option>
                </select>
                <p className="text-[11px] text-muted-foreground">Applied automatically to AI-written social, content, campaign, ad and landing copy.</p>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label>Unit Measurement Configuration</Label>
                  <select value={units} onChange={(e) => setUnits(e.target.value)} className="h-9 rounded-md border border-input bg-transparent px-2 text-sm">
                    <option>Metric & Imperial Dual Mode (kg / 12oz)</option>
                    <option>Metric Only (kg / g)</option>
                    <option>Imperial Only (lb / oz)</option>
                  </select>
                  <p className="text-[11px] text-muted-foreground">AI-written copy uses these units for product weights.</p>
                </div>
                <div className="grid gap-1.5">
                  <Label>Customer Concierge Support Email</Label>
                  <Input value={supportEmail} onChange={(e) => setSupportEmail(e.target.value)} />
                  <p className="text-[11px] text-muted-foreground">Escalated inbox replies point the customer here.</p>
                </div>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg bg-indigo-500/[0.06] p-3">
                <div className="flex items-start gap-2.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-500">
                    <ShieldCheck className="h-5 w-5" />
                  </span>
                  <div className="text-sm">
                    <p className="font-medium">Strict Brand Integrity & Pricing Safeguards</p>
                    <p className="text-xs text-muted-foreground">Blocks approval of copy advertising discounts over 20%.</p>
                  </div>
                </div>
                <Toggle on={integrity} onClick={() => setIntegrity((v) => !v)} label="Brand integrity safeguards" />
              </div>
            </CardContent>
          </Card>

          {/* Localization */}
          <Card>
            <CardContent className="grid gap-4 pt-6">
              <h3 className="flex items-center gap-2 font-semibold">
                <Globe className="h-4 w-4 text-indigo-500" /> Localization & Syntax Standards
              </h3>
              <div className="grid gap-3 md:grid-cols-3">
                <div className="grid min-w-0 gap-1.5">
                  <Label>System Language</Label>
                  <select value={language} disabled className="h-9 w-full min-w-0 max-w-full cursor-not-allowed truncate rounded-md border border-input bg-muted/40 px-2 text-sm opacity-80">
                    <option>English (US)</option>
                  </select>
                  <p className="text-[11px] text-muted-foreground">English (US) only for now — additional locales coming later.</p>
                </div>
                <div className="grid min-w-0 gap-1.5">
                  <Label>Date Convention</Label>
                  <select value={dateFmt} title={dateFmt} onChange={(e) => setDateFmt(e.target.value)} className="h-9 w-full min-w-0 max-w-full truncate overflow-hidden text-ellipsis rounded-md border border-input bg-transparent px-2 text-sm">
                    <option>YYYY-MM-DD (ISO 8601)</option>
                    <option>MM/DD/YYYY (US)</option>
                    <option>DD.MM.YYYY (EU)</option>
                  </select>
                </div>
                <div className="grid min-w-0 gap-1.5">
                  <Label>Number Formatting</Label>
                  <select value={numberFmt} title={numberFmt} onChange={(e) => setNumberFmt(e.target.value)} className="h-9 w-full min-w-0 max-w-full truncate overflow-hidden text-ellipsis rounded-md border border-input bg-transparent px-2 text-sm">
                    <option>1,234,567.89 (Standard)</option>
                    <option>1.234.567,89 (Continental)</option>
                  </select>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Right rail */}
        <div className="flex flex-col gap-6">
          <Card>
            <CardContent className="grid gap-4 pt-6">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 font-semibold" data-tour="settings-alert-dispatch-matrix">
                  <Bell className="h-4 w-4 text-indigo-500" /> Alert Dispatch Matrix
                </h3>
                <span className="text-[11px] font-medium text-emerald-500">
                  ● {Object.values(alerts).filter(Boolean).length} Channels Active
                </span>
              </div>
              <CheckRow title="✉ Daily Executive Briefing" desc="Posts a revenue / customers / campaigns / AI-usage digest to /alerts when you run checks." checked={alerts.briefing} onChange={() => setAlerts((a) => ({ ...a, briefing: !a.briefing }))} />
              <CheckRow title="⚠ Customer Churn Alarms" desc="Raises an alert for customers marked CHURNED in the last 30 days." checked={alerts.churn} onChange={() => setAlerts((a) => ({ ...a, churn: !a.churn }))} />
              <CheckRow title="↗ Spend Spike Intercepts" desc="Flags ad campaigns spending 25%+ over their 7-day average. Needs synced ad data." checked={alerts.spike} onChange={() => setAlerts((a) => ({ ...a, spike: !a.spike }))} />
              <div className="flex cursor-not-allowed items-start gap-2.5 opacity-60" title="No SMS provider connected">
                <input type="checkbox" checked={false} disabled className="mt-1 h-4 w-4 shrink-0 accent-indigo-600" />
                <span>
                  <span className="block text-sm font-medium">▤ Emergency SMS Broadcast</span>
                  <span className="block text-xs text-muted-foreground">Off — no SMS provider connected yet (e.g. Twilio).</span>
                </span>
              </div>
              <div className="rounded-lg bg-indigo-500/[0.06] p-3 text-xs">
                <div className="flex items-center justify-between">
                  <p className="font-semibold">⦿ In-app Alerts Channel</p>
                  <Badge className="bg-emerald-500/15 text-[10px] text-emerald-500">Live</Badge>
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <p className="text-muted-foreground">Checks run on demand — no background scheduler yet. Hits land on <span className="font-medium text-foreground">/alerts</span>.</p>
                </div>
                <div className="mt-2 flex items-center gap-3">
                  <button type="button" onClick={() => void runChecks()} disabled={runningChecks} className="cursor-pointer font-medium text-indigo-500 hover:underline disabled:opacity-50">
                    {runningChecks ? "Running checks…" : "Run checks now ▷"}
                  </button>
                  <button type="button" onClick={() => void sendTestPing()} className="cursor-pointer font-medium text-indigo-500 hover:underline">
                    Send Test Ping ▷
                  </button>
                </div>
                {checkResults && (
                  <ul className="mt-2 flex flex-col gap-1 border-t border-border pt-2">
                    {checkResults.map((r) => (
                      <li key={r.check} className="flex items-start gap-1.5">
                        <span className={r.status === "alerted" ? "text-amber-500" : r.status === "clear" ? "text-emerald-500" : "text-muted-foreground"}>
                          {r.status === "alerted" ? "●" : r.status === "clear" ? "●" : "○"}
                        </span>
                        <span>
                          <span className="font-medium capitalize">{r.check}</span>
                          <span className="text-muted-foreground"> — {r.detail}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="grid gap-2.5 pt-6 text-xs">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                <ShieldCheck className="h-4 w-4 text-indigo-500" /> Security & Session Governance
              </h3>
              {[
                { t: "◷ Session Lifetime", d: "JWT sessions · 30-day lifetime · revoked automatically if the account is suspended", b: "Active" },
                { t: "🔒 Two-Factor Authentication (2FA)", d: "Deliberately off for now — enable it when the workspace is ready", b: "Off" },
                { t: "◍ Google Workspace SAML 2.0", d: "Domain identity lock", b: "Not configured" },
              ].map((s) => (
                <div key={s.t} className="rounded-lg bg-indigo-500/[0.06] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold">{s.t}</p>
                    <Badge variant="secondary" className="shrink-0 text-[10px]">{s.b}</Badge>
                  </div>
                  <p className="text-muted-foreground">{s.d}</p>
                </div>
              ))}
              {user ? (
                <div className="flex items-center gap-2 rounded-lg border border-dashed p-2.5 text-muted-foreground">
                  <Lock className="h-3.5 w-3.5 shrink-0" />
                  Signed in as {user.name ?? user.email ?? "this workspace"} — session policies apply to all operators.
                </div>
              ) : accountsLoading ? null : (
                <div className="flex items-center gap-2 rounded-lg border border-dashed p-2.5 text-muted-foreground">
                  <Lock className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Not signed in —{" "}
                    <a href="/login?callbackUrl=/settings" className="font-medium text-indigo-500 hover:underline">
                      sign in
                    </a>{" "}
                    to manage session policies.
                  </span>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Destructive controls render only for a signed-in operator. The API
              remains the real boundary (it 401/403s without a session); this
              keeps anonymous visitors from being offered the action. */}
          {user && (
          <Card className="border-l-4 border-l-rose-600">
            <CardContent className="grid gap-3 pt-6 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-rose-600 dark:text-rose-400">
                  <span>⚠</span> Danger Zone & Workspace Lifecycle
                </h3>
                <Badge variant="destructive" className="text-[10px]">IRREVERSIBLE</Badge>
              </div>
              <p className="text-muted-foreground">Deleting is permanent and immediate. Everything in this workspace goes with it:</p>
              <ul className="list-disc pl-5 text-muted-foreground">
                <li>Brands, products, campaigns, content and media</li>
                <li>Social connections, inbox history and alerts</li>
                <li>Customers, analytics and all settings on this page</li>
                <li>The billing record for this workspace</li>
              </ul>
              <p className="font-medium text-amber-600 dark:text-amber-400">
                Your card does NOT stop here: if this workspace is on a paid plan, cancel it first via Plans → Manage billing — otherwise Creem keeps billing you for a workspace that no longer exists.
              </p>
              <div className="rounded-lg bg-indigo-500/[0.05] p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold">Delete this workspace</p>
                    <p className="text-muted-foreground">Type the workspace slug below, then confirm. There is no undo.</p>
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-muted-foreground">🔒 Type the workspace slug to confirm</p>
                {confirmDelete ? (
                  <div className="flex flex-col gap-1.5">
                    <Input
                      value={deleteSlug}
                      onChange={(e) => setDeleteSlug(e.target.value)}
                      placeholder={slug || "workspace-slug"}
                      aria-label="Confirm workspace slug"
                      className="h-8 text-xs"
                    />
                    <div className="flex gap-1.5">
                      <Button variant="ghost" size="sm" onClick={() => { setConfirmDelete(false); setDeleteSlug(""); }}>Cancel</Button>
                      <Button variant="destructive" size="sm" onClick={() => void deleteWorkspace()}>Confirm Delete</Button>
                    </div>
                  </div>
                ) : (
                  <Button variant="destructive" size="sm" onClick={() => setConfirmDelete(true)}>
                    <Trash2 className="mr-1 h-3.5 w-3.5" /> Delete Workspace
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
          )}
        </div>
      </div>
    </div>
  );
}
